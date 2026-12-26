import math
from typing import Iterable
import numpy as np
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from app.ml.schemas import (
    MlFeatureSample,
    MlSplitCounts,
    MlValidationSummary,
)

TIER0_MIN_SAMPLES = 120
TIER0_MIN_CLASS = 30
TIER2_MIN_SAMPLES = 250
TIER2_MIN_CLASS = 60

SPLIT_MIN_TRAIN_CLASS = 35
SPLIT_MIN_CAL_CLASS = 8
SPLIT_MIN_HOLDOUT_CLASS = 17

PROMO_MIN_ROC_AUC = 0.70
PROMO_MIN_ROC_AUC_CI_LOW = 0.60
PROMO_MIN_PR_AUC_GAIN = 0.20
PROMO_MAX_ECE = 0.08
PROMO_MIN_LIFT_TOP20 = 1.4


def summarize_binary_counts(labels: Iterable[int | bool]) -> MlSplitCounts:
    arr = [1 if bool(v) else 0 for v in labels]
    pos = sum(arr)
    total = len(arr)
    return MlSplitCounts(total=total, positive=pos, negative=total - pos)


def chronological_three_way_split(
    samples: list[MlFeatureSample],
) -> tuple[list[MlFeatureSample], list[MlFeatureSample], list[MlFeatureSample]]:
    """
    Deterministic temporal split ordered strictly by (cutoff_at, lead_id) ascending:
      oldest 65% -> train
      middle 15% -> calibration
      newest 20% -> unseen holdout
    """
    ordered = sorted(samples, key=lambda s: (s.cutoff_at.timestamp(), s.lead_id))
    n = len(ordered)
    n_train = math.floor(0.65 * n)
    n_cal = math.floor(0.15 * n)
    train = ordered[:n_train]
    cal = ordered[n_train : n_train + n_cal]
    holdout = ordered[n_train + n_cal :]
    return train, cal, holdout


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    if len(y_true) == 0:
        return 1.0
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = float(len(y_true))
    for idx in range(n_bins):
        low, high = bins[idx], bins[idx + 1]
        if idx == n_bins - 1:
            mask = (y_prob >= low) & (y_prob <= high)
        else:
            mask = (y_prob >= low) & (y_prob < high)
        count = int(np.sum(mask))
        if count == 0:
            continue
        acc = float(np.mean(y_true[mask]))
        conf = float(np.mean(y_prob[mask]))
        ece += (count / n) * abs(acc - conf)
    return float(round(ece, 6))


def compute_lift_top_20(y_true: np.ndarray, y_prob: np.ndarray) -> float:
    n = len(y_true)
    prevalence = float(np.mean(y_true)) if n > 0 else 0.0
    if n == 0 or prevalence <= 0.0:
        return 0.0
    k = max(1, math.ceil(0.20 * n))
    top_idx = np.argsort(-y_prob, kind="mergesort")[:k]
    top_rate = float(np.mean(y_true[top_idx]))
    return float(round(top_rate / prevalence, 6))


def bootstrap_auc_intervals(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    *,
    n_bootstrap: int = 1000,
    seed: int = 42,
) -> tuple[tuple[float, float], tuple[float, float]]:
    rng = np.random.default_rng(seed)
    n = len(y_true)
    rocs: list[float] = []
    prs: list[float] = []

    for _ in range(n_bootstrap):
        idx = rng.integers(0, n, size=n)
        yt = y_true[idx]
        if np.min(yt) == np.max(yt):
            continue
        yp = y_prob[idx]
        rocs.append(float(roc_auc_score(yt, yp)))
        prs.append(float(average_precision_score(yt, yp)))

    if not rocs:
        base_roc = float(roc_auc_score(y_true, y_prob))
        base_pr = float(average_precision_score(y_true, y_prob))
        return (base_roc, base_roc), (base_pr, base_pr)

    roc_low, roc_high = np.percentile(rocs, [2.5, 97.5])
    pr_low, pr_high = np.percentile(prs, [2.5, 97.5])
    return (round(float(roc_low), 6), round(float(roc_high), 6)), (
        round(float(pr_low), 6),
        round(float(pr_high), 6),
    )


def evaluate_holdout_predictions(
    *,
    y_true: np.ndarray,
    y_prob: np.ndarray,
    total_counts: MlSplitCounts,
    train_counts: MlSplitCounts | None,
    cal_counts: MlSplitCounts | None,
    holdout_counts: MlSplitCounts | None,
    tier: str,
    deterministic_probs: np.ndarray | None = None,
    active_model_brier: float | None = None,
    n_bootstrap: int = 1000,
    require_full_splits: bool = True,
) -> MlValidationSummary:
    if len(y_true) == 0 or np.min(y_true) == np.max(y_true):
        return MlValidationSummary(
            tier=tier,  # type: ignore[arg-type]
            outcome="REJECTED_INSUFFICIENT_EVIDENCE",
            eligible_for_promotion=False,
            total_samples=total_counts,
            train_split=train_counts,
            calibration_split=cal_counts,
            holdout_split=holdout_counts,
            active_model_brier_score=active_model_brier,
            n_bootstrap=n_bootstrap,
            rejection_reasons=[
                "Holdout split must contain both positive and negative outcomes for validation."
            ],
        )

    roc = round(float(roc_auc_score(y_true, y_prob)), 6)
    pr = round(float(average_precision_score(y_true, y_prob)), 6)
    prevalence = round(float(np.mean(y_true)), 6)
    pr_gain = round(float((pr - prevalence) / max(1e-9, 1.0 - prevalence)), 6)
    brier = round(float(brier_score_loss(y_true, y_prob)), 6)
    ece = compute_ece(y_true, y_prob)
    lift20 = compute_lift_top_20(y_true, y_prob)

    det_brier: float | None = None
    if deterministic_probs is not None and len(deterministic_probs) == len(y_true):
        det_brier = round(float(brier_score_loss(y_true, np.clip(deterministic_probs, 0.0, 1.0))), 6)

    (roc_low, roc_high), (pr_low, pr_high) = bootstrap_auc_intervals(
        y_true, y_prob, n_bootstrap=n_bootstrap
    )

    if tier == "TIER_1":
        return MlValidationSummary(
            tier="TIER_1",
            outcome="PRELIMINARY_CANDIDATE",
            eligible_for_promotion=False,
            total_samples=total_counts,
            train_split=train_counts,
            calibration_split=cal_counts,
            holdout_split=holdout_counts,
            roc_auc=roc,
            roc_auc_ci_low=roc_low,
            roc_auc_ci_high=roc_high,
            pr_auc=pr,
            pr_auc_ci_low=pr_low,
            pr_auc_ci_high=pr_high,
            holdout_prevalence=prevalence,
            pr_auc_normalized_gain=pr_gain,
            brier_score=brier,
            deterministic_brier_score=det_brier,
            active_model_brier_score=active_model_brier,
            ece=ece,
            lift_top_20=lift20,
            n_bootstrap=n_bootstrap,
            rejection_reasons=[
                "Tier 1 preliminary linear model (<250 resolved leads or <60/class) never replaces DETERMINISTIC_V1."
            ],
        )

    reasons: list[str] = []
    missing_full_splits = require_full_splits and (
        not train_counts
        or not cal_counts
        or train_counts.positive < SPLIT_MIN_TRAIN_CLASS
        or train_counts.negative < SPLIT_MIN_TRAIN_CLASS
        or cal_counts.positive < SPLIT_MIN_CAL_CLASS
        or cal_counts.negative < SPLIT_MIN_CAL_CLASS
    )
    if (
        missing_full_splits
        or not holdout_counts
        or holdout_counts.positive < SPLIT_MIN_HOLDOUT_CLASS
        or holdout_counts.negative < SPLIT_MIN_HOLDOUT_CLASS
    ):
        reasons.append(
            "Chronological split failed minimum per-class requirements (train>=35/35, cal>=8/8, holdout>=17/17)."
        )
        return MlValidationSummary(
            tier="TIER_2",
            outcome="REJECTED_INSUFFICIENT_EVIDENCE",
            eligible_for_promotion=False,
            total_samples=total_counts,
            train_split=train_counts,
            calibration_split=cal_counts,
            holdout_split=holdout_counts,
            roc_auc=roc,
            roc_auc_ci_low=roc_low,
            roc_auc_ci_high=roc_high,
            pr_auc=pr,
            pr_auc_ci_low=pr_low,
            pr_auc_ci_high=pr_high,
            holdout_prevalence=prevalence,
            pr_auc_normalized_gain=pr_gain,
            brier_score=brier,
            deterministic_brier_score=det_brier,
            active_model_brier_score=active_model_brier,
            ece=ece,
            lift_top_20=lift20,
            n_bootstrap=n_bootstrap,
            rejection_reasons=reasons,
        )

    if roc < PROMO_MIN_ROC_AUC:
        reasons.append(f"ROC-AUC {roc:.3f} < {PROMO_MIN_ROC_AUC:.2f}.")
    if roc_low < PROMO_MIN_ROC_AUC_CI_LOW:
        reasons.append(f"ROC-AUC 95% CI lower bound {roc_low:.3f} < {PROMO_MIN_ROC_AUC_CI_LOW:.2f}.")
    if pr_gain < PROMO_MIN_PR_AUC_GAIN:
        reasons.append(f"Normalized PR-AUC gain {pr_gain:.3f} < {PROMO_MIN_PR_AUC_GAIN:.2f}.")
    if pr_low <= prevalence:
        reasons.append(f"PR-AUC 95% CI lower bound {pr_low:.3f} <= prevalence {prevalence:.3f}.")
    if det_brier is None or brier >= det_brier:
        reasons.append(
            f"Candidate Brier score ({brier:.4f}) must strictly beat DETERMINISTIC_V1 baseline ({det_brier})."
        )
    if active_model_brier is not None and brier >= active_model_brier:
        reasons.append(
            f"Candidate Brier score ({brier:.4f}) must beat existing ACTIVE model Brier ({active_model_brier:.4f})."
        )
    if ece > PROMO_MAX_ECE:
        reasons.append(f"Expected calibration error {ece:.4f} > {PROMO_MAX_ECE:.2f}.")
    if lift20 < PROMO_MIN_LIFT_TOP20:
        reasons.append(f"Lift@top20% {lift20:.3f} < {PROMO_MIN_LIFT_TOP20:.2f}.")

    passed = len(reasons) == 0
    return MlValidationSummary(
        tier="TIER_2",
        outcome="VALIDATED" if passed else "REJECTED_VALIDATION",
        eligible_for_promotion=passed,
        total_samples=total_counts,
        train_split=train_counts,
        calibration_split=cal_counts,
        holdout_split=holdout_counts,
        roc_auc=roc,
        roc_auc_ci_low=roc_low,
        roc_auc_ci_high=roc_high,
        pr_auc=pr,
        pr_auc_ci_low=pr_low,
        pr_auc_ci_high=pr_high,
        holdout_prevalence=prevalence,
        pr_auc_normalized_gain=pr_gain,
        brier_score=brier,
        deterministic_brier_score=det_brier,
        active_model_brier_score=active_model_brier,
        ece=ece,
        lift_top_20=lift20,
        n_bootstrap=n_bootstrap,
        rejection_reasons=reasons,
    )
