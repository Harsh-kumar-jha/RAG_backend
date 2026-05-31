import { Request, Response, NextFunction } from "express";
import { logger } from "../config";

export const errorMiddleware = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  logger.error(`Unhandled error: ${ err.message }`, { stack: err.stack });

  const status = (err as any).status || 500;
  res.status(status).json({
    status: false,
    message: err.message || "Internal server error",
    ...(process.env.NODE_ENV === "development" ? { stack: err.stack } : {}),
  });
};

export const notFoundMiddleware = (_req: Request, res: Response): void => {
  res.status(404).json({ status: false, message: "Route not found" });
};