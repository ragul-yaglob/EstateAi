import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/security/crypto", () => ({
  decryptSecret: () =>
    JSON.stringify({
      smtpPassword: "test-password",
      oauthAccessToken: "test-access-token",
      accessToken: "test-whatsapp-token",
    }),
}));

import { createEmailProvider } from "@/server/email/provider";
import { createVoiceProvider } from "@/server/voice/provider";
import { createWhatsAppProvider } from "@/server/whatsapp/provider";

describe("communication provider safety", () => {
  it("uses simulated providers for disconnected email and WhatsApp integrations", () => {
    const email = createEmailProvider({
      status: "DISCONNECTED",
      credentialsEnc: "test-encrypted-credentials",
      configJson: {
        mode: "SMTP",
        smtpHost: "smtp.example.test",
        smtpPort: 465,
      },
    });
    const whatsapp = createWhatsAppProvider({
      status: "DISCONNECTED",
      phoneNumberId: "test-phone-number",
      credentialsEnc: "test-encrypted-credentials",
      configJson: { mode: "CLOUD_API" },
    });

    expect(email.mode).toBe("SIMULATED");
    expect(whatsapp.mode).toBe("SIMULATED");
  });

  it("keeps explicitly connected email and WhatsApp provider selection intact", () => {
    const email = createEmailProvider({
      status: "CONNECTED",
      credentialsEnc: "test-encrypted-credentials",
      configJson: {
        mode: "SMTP",
        smtpHost: "smtp.example.test",
        smtpPort: 465,
      },
    });
    const whatsapp = createWhatsAppProvider({
      status: "CONNECTED",
      phoneNumberId: "test-phone-number",
      credentialsEnc: "test-encrypted-credentials",
      configJson: { mode: "CLOUD_API" },
    });
    const voice = createVoiceProvider({ configJson: { mode: "THUNAIVI" } });

    expect(email.mode).toBe("SMTP");
    expect(whatsapp.mode).toBe("CLOUD_API");
    expect(voice.isEnabled).toBe(false);
  });
});
