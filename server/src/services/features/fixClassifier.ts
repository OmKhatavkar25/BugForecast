import { featureSchema, type FeatureSchema } from './schema';

export interface FixClassifier {
  rulesVersion: string;
  isFix(subject: string, body?: string): boolean;
}

/**
 * Conservative, case-insensitive, word-boundary matching. A match is a PROXY for bug-fix activity,
 * not proof of a defect. Rules live in shared/feature-schema.json (and are versioned there).
 */
export function createFixClassifier(schema: FeatureSchema = featureSchema): FixClassifier {
  const include = schema.labelling.include.map((r) => new RegExp(r, 'i'));
  const exclude = schema.labelling.exclude.map((r) => new RegExp(r, 'i'));
  return {
    rulesVersion: schema.labelling.rules_version,
    isFix(subject: string, body = ''): boolean {
      const text = `${subject}\n${body.slice(0, 400)}`;
      if (!include.some((re) => re.test(text))) return false;
      // Exclusions are evaluated on the subject first (prefix rules), then on the combined text.
      if (exclude.some((re) => re.test(subject))) return false;
      // A body-only exclusion should not hide a genuine fix in the subject, so only exclude
      // on combined text when the subject itself lacks an include match.
      const subjectHasFix = include.some((re) => re.test(subject));
      if (!subjectHasFix && exclude.some((re) => re.test(text))) return false;
      return true;
    },
  };
}

export const fixClassifier = createFixClassifier();
