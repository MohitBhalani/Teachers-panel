const { ApiError } = require('../utils/response');

// validate(schema, 'body' | 'query' | 'params')
// Express 5 ma req.query getter-only che, etle defineProperty thi validated value set karie chie.
module.exports = (schema, source = 'body') => (req, res, next) => {
  const { error, value } = schema.validate(req[source], { abortEarly: false, stripUnknown: true });
  if (error) return next(new ApiError(400, error.details.map((d) => d.message).join(', ')));
  Object.defineProperty(req, source, { value, writable: true, configurable: true, enumerable: true });
  next();
};
