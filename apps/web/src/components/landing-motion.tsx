'use client';

import { useRef, type ReactNode } from 'react';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

gsap.registerPlugin(useGSAP, ScrollTrigger);

export function LandingMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from('[data-hero-enter]', { y: 6, duration: 0.35, ease: 'power2.out' });

      gsap.fromTo('[data-signing-pulse]', { scaleX: 0 }, {
        scaleX: 1,
        duration: 0.75,
        ease: 'power2.out',
        scrollTrigger: { trigger: '[data-signing-pulse]', start: 'top 88%', once: true },
      });
    }, root);

    media.add('(min-width: 64rem) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)', () => {
      const lenis = new Lenis({ autoRaf: false, lerp: 0.13, stopInertiaOnNavigate: true });
      const tick = (time: number) => lenis.raf(time * 1000);
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add(tick);

      gsap.timeline({
        scrollTrigger: { trigger: '[data-settlement-scene]', start: 'top 86%', end: 'bottom 59%', scrub: 0.35 },
      })
        .fromTo('[data-settlement-progress]', { scaleX: 0 }, { scaleX: 1, duration: 1, ease: 'none' }, 0)
        .from('[data-settlement-node]', { y: 9, stagger: 0.15, duration: 0.25, ease: 'power2.out' }, 0);

      return () => {
        gsap.ticker.remove(tick);
        lenis.destroy();
      };
    }, root);

    return () => media.revert();
  }, { scope: root });

  return <div ref={root} className="marketing-page bg-background">{children}</div>;
}
