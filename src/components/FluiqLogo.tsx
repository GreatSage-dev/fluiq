import React from 'react';

export function FluiqMark({
  size = 20,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="3.5" rx="0.75" />
      <rect x="3" y="3" width="3.5" height="18" rx="0.75" />
      <rect x="3" y="10.25" width="13" height="3.5" rx="0.75" />
      <rect x="17.5" y="10.25" width="3.5" height="10.75" rx="0.75" />
    </svg>
  );
}

export function FluiqLockup({
  markSize = 20,
  className = '',
  wordmarkClassName = '',
}: {
  markSize?: number;
  className?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span className={`logo-lockup ${className}`.trim()}>
      <FluiqMark size={markSize} />
      <span className={`logo-wordmark ${wordmarkClassName}`.trim()}>fluiq</span>
    </span>
  );
}
