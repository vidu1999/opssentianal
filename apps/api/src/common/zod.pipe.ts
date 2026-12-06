import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

export function validateWithZod<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException({
      error: 'VALIDATION_FAILED',
      message: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}
