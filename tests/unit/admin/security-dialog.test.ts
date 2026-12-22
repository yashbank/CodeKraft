import { describe, expect, it } from "vitest";

import { groupSecret, secretFromUri } from "@/components/admin/system/SecurityDialog";

describe("SecurityDialog helpers", () => {
  it("reads the base32 secret from an otpauth URI", () => {
    const uri =
      "otpauth://totp/CodeKraft:a%40b.com?secret=JBSWY3DPEHPK3PXP&issuer=CodeKraft&digits=6";
    expect(secretFromUri(uri)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("returns empty for a malformed URI or missing secret", () => {
    expect(secretFromUri("not a uri")).toBe("");
    expect(secretFromUri("otpauth://totp/x?issuer=y")).toBe("");
  });

  it("groups the secret in blocks of four", () => {
    expect(groupSecret("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
    expect(groupSecret("ABCDEF")).toBe("ABCD EF");
    expect(groupSecret("")).toBe("");
  });
});
