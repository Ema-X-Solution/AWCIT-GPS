'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Controller, FormProvider, useForm, useFormContext, type Control, type FieldValues, type Path,
  type UseFormProps, type UseFormReturn,
} from 'react-hook-form';
import type { ZodType } from 'zod';

/**
 * The form layer: react-hook-form for the state, zod for the rules, and our own controls for the
 * look. Screens keep drawing the inputs they already have; what changes is that the values, the
 * errors and the submitting state live in one place instead of a `useState` per field.
 *
 * It is deliberately thin. `useZodForm` is `useForm` with a zod resolver; `Field` is the label, the
 * control and the error line in the shape the dashboard already uses; `FormProvider` is re-exported
 * so a multi-tab form can put its tabs in their own components and still reach the same state.
 */
export { FormProvider, useFormContext, Controller };
export type { Control, UseFormReturn };

/** `useForm` with a zod schema, and the submitting flag the buttons read. */
export function useZodForm<T extends FieldValues>(schema: ZodType<T>, options?: Omit<UseFormProps<T>, 'resolver'>) {
  return useForm<T>({ mode: 'onSubmit', ...options, resolver: zodResolver(schema) });
}

interface FieldProps {
  name: string;
  label: string;
  /** A line of help under the control, the way the platform hints at semicolons and units. */
  hint?: string;
  /** The control: an input, a select, a checkbox row, a multi-select. */
  children: React.ReactNode;
  className?: string;
}

/**
 * One labelled control with its own error line. It reads the form from context, so a tab component
 * does not have to thread `control` and `errors` through its props.
 */
export function Field({ name, label, hint, children, className = '' }: FieldProps) {
  const { formState: { errors } } = useFormContext();
  const error = readError(errors, name);
  return (
    <div className={className}>
      <label className="mb-1.5 block text-[12px] font-medium text-ink-dim" htmlFor={name}>{label}</label>
      {children}
      {hint && !error && <p className="mt-1 text-[11px] text-ink-dim">{hint}</p>}
      {error && <p className="mt-1 text-[11px] font-medium text-danger">{error}</p>}
    </div>
  );
}

/** A form's submit line, in the platform's own two buttons. */
export function FormActions({ submitLabel, cancelLabel, onCancel, submitting }: {
  submitLabel: string; cancelLabel: string; onCancel: () => void; submitting: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <button type="submit" disabled={submitting}
        className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-50">
        {submitLabel}
      </button>
      <button type="button" onClick={onCancel} disabled={submitting}
        className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft disabled:opacity-50">
        {cancelLabel}
      </button>
    </div>
  );
}

/**
 * The first message under a field, wherever the field sits in the tree. Nested names ("devices.3")
 * are read as a path, so a repeated row reports its own error.
 */
function readError(errors: Record<string, unknown>, name: string): string | undefined {
  let node: unknown = errors;
  for (const part of name.split('.')) {
    if (node && typeof node === 'object' && part in (node as Record<string, unknown>)) node = (node as Record<string, unknown>)[part];
    else return undefined;
  }
  if (node && typeof node === 'object' && 'message' in node) {
    const message = (node as { message?: unknown }).message;
    return typeof message === 'string' ? message : undefined;
  }
  return undefined;
}

/** A field path, so a tab that sets a value cannot spell the name differently from the form. */
export type FieldPath<T extends FieldValues> = Path<T>;
