import { createSerializationAdapter } from "@tanstack/react-router";
import { AppError, type ErrorCode } from "@/core/errors";

/**
 * Carries an `AppError` from a server function to the browser as an `AppError`.
 * Start registers app adapters ahead of the router's own plugins, so this one
 * matches before `ShallowErrorPlugin`, which would keep the message only. The
 * stack stays on the server.
 */
export const appErrorAdapter = createSerializationAdapter({
	key: "AppError",
	test: (value): value is AppError => value instanceof AppError,
	toSerializable: (error) => ({
		message: error.message,
		code: error.code,
		status: error.status,
		field: error.field,
		requestId: error.requestId,
	}),
	fromSerializable: (fields: {
		message: string;
		code: ErrorCode;
		status: number;
		field: string | undefined;
		requestId: string | undefined;
	}) => {
		const error = new AppError(fields.message, fields.code, fields.status, fields.field);
		if (fields.requestId !== undefined) error.requestId = fields.requestId;
		return error;
	},
});
