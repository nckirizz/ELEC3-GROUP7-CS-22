// Custom error classes. Every error the API sends back goes through one of
// these, so the client always gets the same shape: { "error": "message" }.
// They share one base class (inheritance) and each sets its own HTTP status.

class AppError extends Error {
  constructor(message, status = 500, details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.details = details;
  }

  toJSON() {
    const body = { error: this.message };
    if (this.details) body.details = this.details;
    return body;
  }
}

class ValidationError extends AppError {
  constructor(message, details) {
    super(message, 400, details);
  }
}

class AuthError extends AppError {
  constructor(message = 'Please log in first') {
    super(message, 401);
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'You are not allowed to do this') {
    super(message, 403);
  }
}

class NotFoundError extends AppError {
  constructor(what = 'Record') {
    super(`${what} not found`, 404);
  }
}

/** Thrown when a cottage is already booked for the chosen dates (double booking). */
class BookingConflictError extends AppError {
  constructor(message, details) {
    super(message, 409, details);
  }
}

class ConflictError extends AppError {
  constructor(message) {
    super(message, 409);
  }
}

/** Too many tries in a short time (wrong codes, resending too fast). */
class TooManyRequestsError extends AppError {
  constructor(message, details) {
    super(message, 429, details);
  }
}

/** An outside service (holiday API, weather API, Xendit) failed or timed out. */
class ExternalServiceError extends AppError {
  constructor(service, message) {
    super(message || `${service} is not available right now. Please try again later.`, 503);
    this.service = service;
  }
}

export {
  AppError,
  ValidationError,
  AuthError,
  ForbiddenError,
  NotFoundError,
  BookingConflictError,
  ConflictError,
  ExternalServiceError,
  TooManyRequestsError,
};
