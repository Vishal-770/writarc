'use client';

import { m, useReducedMotion, LazyMotion, domAnimation } from 'motion/react';
import type { ReactNode } from 'react';

export function LandingPanel({ children, step }: { children: ReactNode; step: string | number }) {
  const reduce = useReducedMotion();

  return (
    <LazyMotion features={domAnimation}>
      <m.div key={step}
        initial={reduce ? false : { opacity: 0.65, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}>
        {children}
      </m.div>
    </LazyMotion>
  );
}
