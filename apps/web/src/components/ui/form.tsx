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

/**
 * `useForm` with a zod schema, and the submitting flag the buttons read.
 *
 * The schema is typed with its input left open (`ZodType<T, any>`), not `ZodType<T>`. A zod 4 schema
 * whose input differs from its output - a field with a default, an optional field - has `input =
 * unknown` when only the output is named, and `zodResolver` then returns a `Resolver<FieldValues, any,
 * unknown>` that `useForm<T>` cannot take. Opening the input keeps the resolver on `Resolver<any, any,
 * T>` while the form's values stay `T`, so `watch` and `setValue` are still checked against the
 * schema's output.
 *
 * The third argument is left at its default, and that is not cosmetic: writing `ZodType<T, any, any>`
 * silences the `Internals` link to `Output`, and TypeScript then cannot infer `T` from a plain
 * `z.object({...})` at all - it falls back to the `FieldValues` constraint. Every store in the app was
 * quietly untyped that way, which only showed where a callback named a concrete type (the devices
 * dialog) and as `any` leaking into `.filter`/`.map` callbacks.
 */
export function useZodForm<T extends FieldValues>(
  schema: ZodType<T, any>,
  /**
   * `NoInfer` is the point of this signature: the values type comes from the schema, never from the
   * defaults. Without it the two arguments are inferred together and the defaults win - an empty
   * `deviceIds: []` in a form's defaults made that field `never[]`, and the first `reset()` with a
   * real list was a type error. A form that also wants its defaults checked against the schema names
   * its values type explicitly (`useZodForm<Values>(schema, ...)`), which is what the forms whose
   * defaults are not already a typed constant do.
   */
  options?: NoInfer<Omit<UseFormProps<T>, 'resolver'>>,
) {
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

/**
 * The button row every form ends with: «حفظ» first, «الغاء» after it, each at its own end of the row.
 *
 * The sides follow the reading direction, not a fixed corner, because the row is laid out in the
 * document's own direction: in Arabic the submit sits at the far right and the cancel at the far left;
 * in English it mirrors. One component, so a form gets the rule by using it instead of repeating the
 * markup and drifting.
 */
export function FormActions({ submitLabel, cancelLabel, onCancel, submitting, className = '', together = false, submitTestId }: {
  submitLabel: string; cancelLabel: string; onCancel: () => void; submitting: boolean;
  /** For a form that draws its own frame around the row. */
  className?: string;
  /**
   * Both buttons at the submit's own end, cancel outermost, the way the platform's own forms draw
   * them, instead of one at each end.
   */
  together?: boolean;
  /** The end-to-end suite's handle on the button, where a screen already has one. */
  submitTestId?: string;
}) {
  if (together) {
    return (
      <div className={`flex w-full items-center justify-start gap-2 ${className}`}>
        <button type="button" onClick={onCancel} disabled={submitting}
          className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft disabled:opacity-50">
          {cancelLabel}
        </button>
        <button type="submit" disabled={submitting}
          className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-50">
          {submitLabel}
        </button>
      </div>
    );
  }
  return (
    <div className={`flex w-full items-center justify-between gap-2 ${className}`}>
      <button type="submit" disabled={submitting} data-testid={submitTestId}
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
 *
 * Exported because a screen that draws its own error line needs the same read: `formState.errors.x`
 * is not always a plain `FieldError` - a field whose schema trims or transforms it carries a union
 * type, and `errors.x.message` is then a type error rather than a string.
 */
export function readError(errors: unknown, name: string): string | undefined {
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
