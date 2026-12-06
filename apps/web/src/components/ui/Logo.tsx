/* eslint-disable @next/next/no-img-element */
interface Props { className?: string; variant?: 'full' | 'mark' }

/**
 * AWCIT brand artwork. `full` is the satellite lock-up with the wordmark, `mark` the satellite alone.
 * Height is fixed by the caller and the width follows the file, so it is never stretched or squashed.
 */
export function Logo({ className = 'h-9', variant = 'full' }: Props) {
  const src = variant === 'mark' ? '/brand/awcit-mark.png' : '/brand/awcit-logo.png';
  return <img src={src} alt="AWCIT" className={`${className} w-auto max-w-full object-contain`} />;
}
