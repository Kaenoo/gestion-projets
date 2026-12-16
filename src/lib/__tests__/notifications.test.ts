import { describe, expect, it } from "vitest";
import { extractMentionedUserIds } from "../notifications";

describe("extractMentionedUserIds", () => {
  const collaborators = [
    { id: "u1", name: "Alice Martin", email: "alice@test.local" },
    { id: "u2", name: "Bob Dupont", email: "bob@test.local" },
    { id: "u3", name: "Claire", email: "claire@test.local" },
  ];

  it("détecte les mentions par prénom, nom complet ou email", () => {
    expect(extractMentionedUserIds("Bonjour @Alice, peux-tu voir ?", collaborators)).toEqual(["u1"]);
    expect(extractMentionedUserIds("CC @Bob Dupont et @claire@test.local.", collaborators).sort()).toEqual(["u2", "u3"]);
  });

  it("ignore les adresses ou faux positifs sans délimiteur", () => {
    expect(extractMentionedUserIds("pas de mention ici", collaborators)).toEqual([]);
    expect(extractMentionedUserIds("test@alicedomain.fr", collaborators)).toEqual([]);
  });
});
