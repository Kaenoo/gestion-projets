import type { FieldType } from "@prisma/client";

export const FIELD_TYPES: FieldType[] = ["TEXT", "NUMBER", "DATE", "SELECT", "BOOLEAN", "USER"];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "Texte",
  NUMBER: "Nombre",
  DATE: "Date",
  SELECT: "Liste déroulante",
  BOOLEAN: "Case à cocher",
  USER: "Membre",
};

export type StoredFieldValue = {
  textValue: string | null;
  numberValue: number | null;
  dateValue: Date | null;
  boolValue: boolean | null;
  userValue: string | null;
};

const EMPTY_VALUE: StoredFieldValue = {
  textValue: null,
  numberValue: null,
  dateValue: null,
  boolValue: null,
  userValue: null,
};

export type ValidationResult =
  | { ok: true; data: StoredFieldValue; display: string | null }
  | { ok: false; error: string };

/** Valide et normalise une valeur de champ personnalisé selon son type strict. */
export function validateCustomFieldValue(
  field: { type: FieldType; options: string[] },
  raw: unknown,
  collaboratorIds?: Set<string>,
): ValidationResult {
  if (raw === null || raw === undefined || (raw === "" && field.type !== "BOOLEAN")) {
    return { ok: true, data: { ...EMPTY_VALUE }, display: null };
  }

  switch (field.type) {
    case "TEXT": {
      if (typeof raw !== "string") return { ok: false, error: "Texte attendu" };
      const trimmed = raw.trim();
      if (!trimmed) return { ok: true, data: { ...EMPTY_VALUE }, display: null };
      if (trimmed.length > 500) return { ok: false, error: "500 caractères maximum" };
      return { ok: true, data: { ...EMPTY_VALUE, textValue: trimmed }, display: trimmed };
    }

    case "NUMBER": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.replace(",", ".")) : NaN;
      if (!Number.isFinite(n)) return { ok: false, error: "Nombre invalide" };
      return { ok: true, data: { ...EMPTY_VALUE, numberValue: n }, display: String(n) };
    }

    case "DATE": {
      if (typeof raw !== "string") return { ok: false, error: "Date invalide" };
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return { ok: false, error: "Date invalide" };
      return {
        ok: true,
        data: { ...EMPTY_VALUE, dateValue: d },
        display: d.toISOString().slice(0, 10),
      };
    }

    case "SELECT": {
      if (typeof raw !== "string") return { ok: false, error: "Option invalide" };
      if (!field.options.includes(raw)) return { ok: false, error: "Option non autorisée pour ce champ" };
      return { ok: true, data: { ...EMPTY_VALUE, textValue: raw }, display: raw };
    }

    case "BOOLEAN": {
      if (typeof raw !== "boolean") return { ok: false, error: "Booléen attendu" };
      return { ok: true, data: { ...EMPTY_VALUE, boolValue: raw }, display: raw ? "Oui" : "Non" };
    }

    case "USER": {
      if (typeof raw !== "string") return { ok: false, error: "Membre invalide" };
      if (collaboratorIds && !collaboratorIds.has(raw)) {
        return { ok: false, error: "L'utilisateur doit être collaborateur du projet" };
      }
      return { ok: true, data: { ...EMPTY_VALUE, userValue: raw }, display: raw };
    }
  }
}

export function extractFieldValue(
  type: FieldType,
  row: {
    textValue?: string | null;
    numberValue?: number | null;
    dateValue?: Date | string | null;
    boolValue?: boolean | null;
    userValue?: string | null;
  } | null | undefined,
): string | number | boolean | null {
  if (!row) return null;
  switch (type) {
    case "TEXT":
    case "SELECT":
      return row.textValue ?? null;
    case "NUMBER":
      return row.numberValue ?? null;
    case "DATE": {
      if (!row.dateValue) return null;
      const d = row.dateValue instanceof Date ? row.dateValue : new Date(row.dateValue);
      return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    }
    case "BOOLEAN":
      return row.boolValue ?? null;
    case "USER":
      return row.userValue ?? null;
  }
}
