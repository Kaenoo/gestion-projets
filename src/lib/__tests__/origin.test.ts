import { afterEach, describe, expect, it } from "vitest";
import { sameOrigin } from "../origin";

function req(headers: Record<string, string>) {
  return new Request("http://0.0.0.0:3000/api/projects/x", { method: "POST", headers });
}

describe("sameOrigin", () => {
  const saved = process.env.APP_URL;

  afterEach(() => {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
  });

  it("accepte un accès via IP LAN dans Host", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({ origin: "http://192.168.1.42:3000", host: "192.168.1.42:3000" }))).toBe(true);
  });

  it("accepte un nom d'hôte LAN dans Host", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({ origin: "http://srv-gestion.local:3000", host: "srv-gestion.local:3000" }))).toBe(true);
  });

  it("accepte X-Forwarded-Host derrière un proxy", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({
      origin: "http://gestion.example.com:3000",
      host: "0.0.0.0:3000",
      "x-forwarded-host": "gestion.example.com:3000",
    }))).toBe(true);
  });

  it("accepte APP_URL comme origine configurée", () => {
    process.env.APP_URL = "http://192.168.10.5:3000";
    expect(sameOrigin(req({ origin: "http://192.168.10.5:3000", host: "0.0.0.0:3000" }))).toBe(true);
  });

  it("rejette une origine externe", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({ origin: "http://evil.example:3000", host: "192.168.1.42:3000" }))).toBe(false);
  });

  it("rejette une origine sans hôte correspondant", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({ origin: "http://evil.example:3000" }))).toBe(false);
  });

  it("gère l'absence d'Origin (client non navigateur)", () => {
    delete process.env.APP_URL;
    expect(sameOrigin(req({ host: "192.168.1.42:3000" }))).toBe(true);
    expect(sameOrigin(req({ "sec-fetch-site": "cross-site", host: "192.168.1.42:3000" }))).toBe(false);
  });
});
