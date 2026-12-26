export type PropertyAvailabilityStatus = "AVAILABLE" | "RESERVED" | "SOLD" | "INACTIVE";

const PROPERTY_STATUS_TRANSITIONS: Record<
  PropertyAvailabilityStatus,
  readonly PropertyAvailabilityStatus[]
> = {
  AVAILABLE: ["RESERVED", "SOLD", "INACTIVE"],
  RESERVED: ["AVAILABLE", "SOLD", "INACTIVE"],
  SOLD: ["AVAILABLE", "INACTIVE"],
  INACTIVE: ["AVAILABLE"],
};

export function isValidPropertyStatusTransition(
  from: PropertyAvailabilityStatus,
  to: PropertyAvailabilityStatus
): boolean {
  return from === to || PROPERTY_STATUS_TRANSITIONS[from].includes(to);
}

export function getPropertyStatusChoices(
  current: PropertyAvailabilityStatus | null
): PropertyAvailabilityStatus[] {
  return current
    ? [current, ...PROPERTY_STATUS_TRANSITIONS[current]]
    : ["AVAILABLE", "RESERVED", "SOLD", "INACTIVE"];
}
