import { Request, Response, NextFunction } from 'express';
import { GrantServerError } from '../../types/index.js';
import { logger } from '../../config/config.js';

/**
 * API response format
 */
interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  count?: number;
  error?: string;
  code?: string;
  retryable?: boolean;
}

/**
 * Create success response
 */
export function successResponse<T>(data: T, count?: number): ApiResponse<T> {
  const response: ApiResponse<T> = {
    success: true,
    data,
  };

  if (count !== undefined) {
    response.count = count;
  }

  return response;
}

/**
 * Create error response
 */
export function errorResponse(
  error: string,
  code?: string,
  retryable?: boolean
): ApiResponse {
  return {
    success: false,
    error,
    code,
    retryable,
  };
}

/**
 * Express error handling middleware
 */
export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // express.json() could not read the body (it is not valid JSON): the caller's mistake, so 400. The error object carries
  // the raw body, which may hold what a person typed, so it is neither logged nor echoed.
  if (err.type === 'entity.parse.failed') {
    logger.warn(`API error on ${req.method} ${req.path}: the request body was not valid JSON`);
    res.status(400).json(errorResponse('The request is not valid.', 'VALIDATION_ERROR', false));
    return;
  }

  logger.error(`API error on ${req.method} ${req.path}:`, err);

  // Handle GrantServerError
  if (err instanceof GrantServerError) {
    res.status(getStatusCode(err.code)).json(
      errorResponse(err.message, err.code, err.retryable)
    );
    return;
  }

  // Handle validation errors (from Zod or other validators)
  if (err.name === 'ValidationError' || err.name === 'ZodError') {
    res.status(400).json(
      errorResponse(
        err.message || 'Invalid request parameters',
        'VALIDATION_ERROR',
        false
      )
    );
    return;
  }

  // Handle generic errors
  res.status(500).json(
    errorResponse(
      'An unexpected error occurred. Please try again later.',
      'INTERNAL_ERROR',
      true
    )
  );
}

/**
 * Get HTTP status code from error code
 */
function getStatusCode(errorCode: string): number {
  switch (errorCode) {
    case 'RATE_LIMIT_EXCEEDED':
      return 429;
    case 'INVALID_API_KEY':
    case 'MISSING_CONFIG':
      return 503; // Service unavailable
    case 'NOT_FOUND':
      return 404;
    case 'MISSING_PARAMETER':
    case 'VALIDATION_ERROR':
      return 400;
    case 'API_TIMEOUT':
    case 'NETWORK_ERROR':
    case 'API_ERROR':
      return 502; // Bad gateway
    default:
      return 500;
  }
}

/**
 * Async route handler wrapper
 * Catches async errors and passes them to error middleware
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<any>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
