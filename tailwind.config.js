/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Surfaces
        obsidian: {
          DEFAULT: '#0A0D14', // main window background
          bar: '#0F141F', // title bar, sub-bars, inputs
          card: '#141B29', // cards and panels
          raised: '#101725', // rows inside cards
          slate: '#1E293B', // secondary buttons, disabled toggles
        },
        // Brand
        brand: {
          primary: '#2563EB', // Electric Blue
          'primary-hover': '#1D4ED8',
          accent: '#38BDF8', // Cyan-Blue highlights
          soft: '#7DD3FC', // text on tinted accent fills
          active: '#3B82F6', // glowing active borders
        },
        // Status (fills) + lighter "-text" tints that stay readable on dark
        status: {
          success: '#10B981',
          'success-text': '#34D399',
          danger: '#EF4444',
          'danger-text': '#F87171',
          warning: '#F59E0B',
          'warning-text': '#FBBF24',
        },
        // Text
        ink: {
          DEFAULT: '#F8FAFC',
          body: '#CBD5E1',
          muted: '#94A3B8',
        },
      },
      borderColor: {
        // `border` alone = the standard 1px card border
        DEFAULT: 'rgba(59, 130, 246, 0.16)',
        line: {
          DEFAULT: 'rgba(59, 130, 246, 0.16)',
          strong: 'rgba(59, 130, 246, 0.35)',
          subtle: 'rgba(148, 163, 184, 0.14)',
        },
      },
      fontFamily: {
        // Variable fonts from @fontsource-variable (bundled, no network at runtime)
        display: ['"Space Grotesk Variable"', '"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        micro: ['0.6875rem', { lineHeight: '1rem' }], // 11px
        eyebrow: ['0.65625rem', { lineHeight: '1rem', letterSpacing: '0.06em' }], // 10.5px
      },
      height: {
        titlebar: '2.5rem', // 40px
        statusbar: '1.875rem', // 30px
      },
      boxShadow: {
        'glow-primary': '0 0 0 1px #3B82F6, 0 0 40px rgba(59, 130, 246, 0.5)',
        'glow-accent': '0 0 12px 1px rgba(56, 189, 248, 0.5)',
        'glow-success': '0 0 16px rgba(52, 211, 153, 0.25)',
        'card-hover': '0 16px 40px rgba(0, 0, 0, 0.5), 0 0 28px rgba(56, 189, 248, 0.18)',
      },
      backgroundImage: {
        'hub-glow':
          'radial-gradient(ellipse 820px 360px at 50% 30%, rgba(37, 99, 235, 0.16), transparent 70%)',
        'strip-glow':
          'linear-gradient(90deg, rgba(37, 99, 235, 0.06), rgba(37, 99, 235, 0.2) 50%, rgba(37, 99, 235, 0.06))',
      },
      keyframes: {
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.35' },
        },
      },
      animation: {
        'pulse-soft': 'pulse-soft 2.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
