'use client'

import React from 'react'

interface LandingAnimatedTextProps {
  text: string
  delayMs?: number
}

export function LandingAnimatedText({ text, delayMs = 0 }: LandingAnimatedTextProps) {
  return (
    <span aria-label={text}>
      {text.split('').map((char, index) => (
        <span
          key={`${text}-${index}`}
          className="landing-char-reveal"
          style={{
            animationDelay: `${delayMs + index * 32}ms`,
            display: char === ' ' ? 'inline' : 'inline-block',
          }}
        >
          {char === ' ' ? '\u00A0' : char}
        </span>
      ))}
    </span>
  )
}
