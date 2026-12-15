/** Error that maps 1:1 to the OpenAPI Error object: { error: { code, message, fields? } }. */
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const errors = {
  badRequest: (message = 'Neplatný požadavek.', code = 'BAD_REQUEST') => new ApiError(400, code, message),
  validation: (fields, message = 'Zkontrolujte vyplněné údaje.') =>
    new ApiError(422, 'VALIDATION_ERROR', message, fields),
  unauthorized: (message = 'Přihlaste se prosím znovu.') => new ApiError(401, 'UNAUTHORIZED', message),
  forbidden: (message = 'K této akci nemáte oprávnění.') => new ApiError(403, 'FORBIDDEN', message),
  notFound: (message = 'Požadovaný záznam neexistuje.') => new ApiError(404, 'NOT_FOUND', message),
};
