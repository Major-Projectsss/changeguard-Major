import { AnalyzeChangeBody } from './changes.types.js';

export class ChangesValidator {
  public static validateAnalyze(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as AnalyzeChangeBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object') {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (!body.title || typeof body.title !== 'string') {
      errors.push('Title is required');
    }

    if (!body.repository || typeof body.repository !== 'string') {
      errors.push('Repository is required');
    }

    if (!body.files || !Array.isArray(body.files)) {
      errors.push('Files array is required');
    }
    if (Array.isArray(body.files)) {
      const validStatuses = [
        'added',
        'removed',
        'modified',
        'renamed',
        'copied',
        'changed',
        'unchanged',
      ];

      body.files.forEach((file, index) => {
        if (!file || typeof file.filename !== 'string' || !file.filename.trim()) {
          errors.push(`File at index ${index} must have a filename`);
        }

        if (
          file?.status !== undefined &&
          !validStatuses.includes(file.status)
        ) {
          errors.push(`Invalid status for file at index ${index}`);
        }
      });
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }
}
