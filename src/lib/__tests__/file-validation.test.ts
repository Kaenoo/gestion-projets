import { describe, expect, it } from "vitest";
import { ATTACHMENT_MAX_BYTES, detectImageKind, imageExtension, IMAGE_MIME, validateAttachment } from "../file-validation";

const bytes = (s: string) => new Uint8Array(Buffer.from(s, "hex"));

describe("detectImageKind", () => {
  it("reconnaît les quatre formats autorisés par signature", () => {
    expect(detectImageKind(bytes("89504e470d0a1a0a0000000d49484452"))).toBe("png");
    expect(detectImageKind(bytes("ffd8ffe000104a4649460001"))).toBe("jpg");
    expect(detectImageKind(bytes("47494638396101000100800000"))).toBe("gif");
    expect(detectImageKind(bytes("524946461a000000574542505650384e"))).toBe("webp");
  });

  it("rejette un faux type déclaré", () => {
    expect(detectImageKind(new TextEncoder().encode("ceci n'est pas une image"))).toBeNull();
    expect(detectImageKind(new Uint8Array())).toBeNull();
  });

  it("rejette un en-tête tronqué", () => {
    expect(detectImageKind(bytes("89504e47"))).toBeNull();
    expect(detectImageKind(bytes("ffd8"))).toBeNull();
  });

  it("mappe correctement extensions et MIME", () => {
    expect(imageExtension("image/jpeg")).toBe("jpg");
    expect(imageExtension("application/pdf")).toBeNull();
    expect(IMAGE_MIME.jpg).toBe("image/jpeg");
  });
});

const zipOffice = bytes("504b0304" + "0000");
const oleOffice = bytes("d0cf11e0a1b11ae1" + "0000");

describe("validateAttachment", () => {
  it("accepte un PDF dont la signature et l'extension correspondent", () => {
    expect(validateAttachment({ name: "contrat.PDF", type: "application/pdf" }, bytes("255044462d312e340a"))).toEqual({
      category: "pdf", mime: "application/pdf", ext: "pdf", previewable: true,
    });
  });

  it("accepte les documents bureautiques ZIP et OLE", () => {
    expect(validateAttachment({ name: "notes.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, zipOffice)?.ext).toBe("docx");
    expect(validateAttachment({ name: "ancien.xls", type: "application/vnd.ms-excel" }, oleOffice)?.ext).toBe("xls");
  });

  it("refuse une signature incohérente avec le type déclaré", () => {
    expect(validateAttachment({ name: "image.png", type: "image/png" }, bytes("255044462d"))).toBeNull();
    expect(validateAttachment({ name: "faux.pdf", type: "application/pdf" }, bytes("504b0304"))).toBeNull();
    expect(validateAttachment({ name: "notes.docx", type: "application/vnd.ms-excel" }, zipOffice)).toBeNull();
  });

  it("refuse une extension non concordante et les types inconnus", () => {
    expect(validateAttachment({ name: "faux.png", type: "image/jpeg" }, bytes("89504e470d0a1a0a"))).toBeNull();
    expect(validateAttachment({ name: "script.exe", type: "application/octet-stream" }, bytes("4d5a9000"))).toBeNull();
  });

  it("fixe une limite de 10 Mo", () => {
    expect(ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});
