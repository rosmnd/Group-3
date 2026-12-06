class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
const bad = (m, d) => new ApiError(400, m, d);
const forbidden = (m = 'Forbidden') => new ApiError(403, m);
const notFound = (m = 'Not found') => new ApiError(404, m);
const conflict = (m) => new ApiError(409, m);

// Wrap async express handlers so rejections reach the error middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Parse request body/query with a zod schema.
function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw bad('Validation failed', r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`));
  }
  return r.data;
}

module.exports = { ApiError, bad, forbidden, notFound, conflict, wrap, parse };
