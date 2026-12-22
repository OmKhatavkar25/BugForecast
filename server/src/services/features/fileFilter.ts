import { featureSchema, type FeatureSchema } from './schema';

export interface FileFilter {
  isEligiblePath(filePath: string): boolean;
  maxFileBytes: number;
  maxAvgLineLength: number;
}

export function createFileFilter(schema: FeatureSchema = featureSchema): FileFilter {
  const ff = schema.file_filter;
  const exts = new Set(ff.extensions.map((e) => e.toLowerCase()));
  const dirs = new Set(ff.exclude_dir_segments.map((d) => d.toLowerCase()));
  const patterns = ff.exclude_name_patterns.map((p) => new RegExp(p, 'i'));
  return {
    maxFileBytes: ff.max_file_bytes,
    maxAvgLineLength: ff.max_avg_line_length,
    isEligiblePath(filePath: string): boolean {
      const p = filePath.replace(/\\/g, '/');
      const segments = p.split('/');
      const name = segments[segments.length - 1];
      const dot = name.lastIndexOf('.');
      if (dot <= 0) return false; // no extension (or dotfile)
      if (!exts.has(name.slice(dot).toLowerCase())) return false;
      for (let i = 0; i < segments.length - 1; i++) {
        if (dirs.has(segments[i].toLowerCase())) return false;
      }
      return !patterns.some((re) => re.test(name));
    },
  };
}

export const fileFilter = createFileFilter();
