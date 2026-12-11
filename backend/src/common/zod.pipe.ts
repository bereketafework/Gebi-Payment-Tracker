import { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from './errors.ts';

/** Validates and transforms a request part with a zod schema; errors map to VALIDATION_FAILED (400). */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const details = result.error.issues.map((i) => ({ field: i.path.join('.') || undefined, issue: i.message }));
    throw new AppError('VALIDATION_FAILED', details[0]?.issue ?? 'Invalid request', details);
  }
}

export const zBody = <T extends z.ZodType>(schema: T) => new ZodPipe(schema);
