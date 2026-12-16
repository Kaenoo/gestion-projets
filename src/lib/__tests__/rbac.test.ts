import { describe, expect, it } from "vitest";
import { getInvitationStatus, hasRoleLevel, maxProjectRole, resolveProjectRole } from "../rbac";

describe("hasRoleLevel", () => {
  it("respecte la hiérarchie VIEWER < MEMBER < MANAGER", () => {
    expect(hasRoleLevel("MANAGER", "VIEWER")).toBe(true);
    expect(hasRoleLevel("MANAGER", "MEMBER")).toBe(true);
    expect(hasRoleLevel("MANAGER", "MANAGER")).toBe(true);

    expect(hasRoleLevel("MEMBER", "VIEWER")).toBe(true);
    expect(hasRoleLevel("MEMBER", "MEMBER")).toBe(true);
    expect(hasRoleLevel("MEMBER", "MANAGER")).toBe(false);

    expect(hasRoleLevel("VIEWER", "VIEWER")).toBe(true);
    expect(hasRoleLevel("VIEWER", "MEMBER")).toBe(false);
    expect(hasRoleLevel("VIEWER", "MANAGER")).toBe(false);
  });
});

describe("maxProjectRole", () => {
  it("retourne le rôle le plus élevé parmi plusieurs sources", () => {
    expect(maxProjectRole([null, undefined])).toBeNull();
    expect(maxProjectRole(["VIEWER", "MEMBER"])).toBe("MEMBER");
    expect(maxProjectRole(["VIEWER", "MANAGER", "MEMBER"])).toBe("MANAGER");
    expect(maxProjectRole(["VIEWER"])).toBe("VIEWER");
  });
});

describe("resolveProjectRole (multi-sources)", () => {
  it("un ADMIN global est manager du projet", () => {
    expect(
      resolveProjectRole({
        globalRole: "ADMIN",
        projectMemberRole: null,
        spaceMemberRole: null,
        visibility: "PRIVATE",
      }),
    ).toBe("MANAGER");
  });

  it("combine direct + groupes + espace en retenant toujours le rôle le plus élevé", () => {
    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: "VIEWER",
        spaceMemberRole: "MEMBER",
        projectGroupRoles: ["VIEWER"],
        spaceGroupRoles: ["MANAGER"],
        visibility: "PRIVATE",
      }),
    ).toBe("MANAGER");

    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: "MEMBER",
        spaceMemberRole: "MANAGER",
        visibility: "PRIVATE",
      }),
    ).toBe("MANAGER");

    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: null,
        spaceMemberRole: null,
        projectGroupRoles: ["VIEWER", "MEMBER"],
        visibility: "PRIVATE",
      }),
    ).toBe("MEMBER");
  });

  it("projet public interne: hérite des sources, sinon lecteur par défaut", () => {
    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: null,
        spaceMemberRole: "MEMBER",
        visibility: "PUBLIC_INTERNAL",
      }),
    ).toBe("MEMBER");

    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: null,
        spaceMemberRole: null,
        visibility: "PUBLIC_INTERNAL",
      }),
    ).toBe("VIEWER");
  });

  it("projet privé: aucun accès sans appartenance directe, groupe ou espace", () => {
    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: null,
        spaceMemberRole: null,
        projectGroupRoles: [],
        spaceGroupRoles: [],
        visibility: "PRIVATE",
      }),
    ).toBeNull();

    expect(
      resolveProjectRole({
        globalRole: "USER",
        projectMemberRole: null,
        spaceMemberRole: "VIEWER",
        visibility: "PRIVATE",
      }),
    ).toBe("VIEWER");
  });
});

describe("getInvitationStatus", () => {
  it("retourne USED si utilisée, EXPIRED si dépassée et non utilisée, PENDING sinon", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    expect(getInvitationStatus({ usedAt: new Date("2026-12-10T10:00:00Z"), expiresAt: new Date("2026-12-01T00:00:00Z") }, now)).toBe("USED");
    expect(getInvitationStatus({ usedAt: null, expiresAt: new Date("2026-12-15T11:59:59Z") }, now)).toBe("EXPIRED");
    expect(getInvitationStatus({ usedAt: null, expiresAt: new Date("2026-12-16T00:00:00Z") }, now)).toBe("PENDING");
  });
});
