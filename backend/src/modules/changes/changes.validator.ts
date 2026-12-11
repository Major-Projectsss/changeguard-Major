import { AnalyzeChangeBody } from './changes.types.js';

export class ChangesValidator {
  public static validateAnalyze(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as AnalyzeChangeBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object') {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (!body.repository || typeof body.repository !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(body.repository.trim())) {
      errors.push('A repository in owner/name format is required');
    }

    if (!Number.isInteger(body.pullRequestNumber) || body.pullRequestNumber < 1) {
      errors.push('A positive GitHub pull request number is required');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }
}
