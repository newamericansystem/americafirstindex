import type { FastifyRequest } from 'fastify';
import { badRequest, HttpError } from './http-errors.ts';

export type UploadedFile = { buffer: Buffer; filename: string; mimetype: string };

/**
 * Reads a multipart/form-data body with at most one file (field `file`) and some text fields,
 * in any order. Oversized files fail with 413 `tooLargeMessage`.
 */
export async function readMultipart(
  req: FastifyRequest,
  { maxFileBytes, tooLargeMessage }: { maxFileBytes: number; tooLargeMessage: string },
): Promise<{ file: UploadedFile | null; fields: Record<string, string> }> {
  if (!req.isMultipart()) throw badRequest('Expected multipart/form-data');
  const fields: Record<string, string> = {};
  let file: UploadedFile | null = null;
  try {
    for await (const part of req.parts({ limits: { fileSize: maxFileBytes, files: 1, fields: 20, fieldSize: 20_000 } })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file') throw badRequest(`Unexpected file field "${part.fieldname}"`);
        file = { buffer: await part.toBuffer(), filename: part.filename, mimetype: part.mimetype };
      } else if (typeof part.value === 'string') {
        fields[part.fieldname] = part.value;
      }
    }
  } catch (err) {
    if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new HttpError(413, 'payload_too_large', tooLargeMessage);
    }
    throw err;
  }
  return { file, fields };
}
