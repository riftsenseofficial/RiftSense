/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Surfaces
        obsidian: {
          DEFAULT: '#0B0F19', // main window background
          bar: '#0E131F', // title bar, sub-bars, inputs
          card: '#111622', // cards and panels
          raised: '#161D2E', // rows inside cards
          slate: '#1E293B', // secondary buttons, disabled toggles
        },
        // Brand
        brand: {
          primary: '#10B981', // Emerald (v2.6.0)
          'primary-hover': '#34D399',
          accent: '#2DD4BF', // Turquoise highlights
          soft: '#99F6E4', // text on tinted accent fills
          active: '#10B981', // glowing active borders
          gold: '#D4AF37', // PRO / Elite and S+ badges only
          'gold-text': '#E8CC6A',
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
        DEFAULT: 'rgba(148, 178, 200, 0.12)',
        line: {
          DEFAULT: 'rgba(148, 178, 200, 0.12)',
          strong: 'rgba(16, 185, 129, 0.4)',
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
        'glow-primary': '0 0 0 1px #10B981, 0 0 40px rgba(16, 185, 129, 0.4)',
        'glow-accent': '0 0 12px 1px rgba(16, 185, 129, 0.4)',
        'glow-success': '0 0 16px rgba(52, 211, 153, 0.25)',
        'card-hover': '0 16px 40px rgba(0, 0, 0, 0.5), 0 0 28px rgba(16, 185, 129, 0.14)',
      },
      backgroundImage: {
        'hub-glow':
          'radial-gradient(ellipse 820px 360px at 50% 30%, rgba(16, 185, 129, 0.07), transparent 70%)',
        'strip-glow':
          'linear-gradient(90deg, rgba(16, 185, 129, 0.05), rgba(16, 185, 129, 0.14) 50%, rgba(16, 185, 129, 0.05))',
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
