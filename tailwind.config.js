/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Surfaces
        obsidian: {
          DEFAULT: '#0E0D19', // main window background (v3.0 purple client design)
          bar: '#121124', // title bar, sub-bars, inputs
          card: '#16152A', // cards and panels
          raised: '#1E1C36', // rows inside cards
          slate: '#2A2847', // secondary buttons, disabled toggles
        },
        // Brand
        brand: {
          primary: '#7B5CFA', // RiftSense purple (v3.0)
          'primary-hover': '#9479FF',
          accent: '#A28CFF', // light purple highlights
          soft: '#C9BCFF', // text on tinted accent fills
          active: '#7B5CFA', // glowing active borders
          gold: '#D4AF37', // PRO / Elite and S+ badges only
          'gold-text': '#E8CC6A',
        },
        // Status (fills) + lighter "-text" tints that stay readable on dark
        status: {
          success: '#2BD99F',
          'success-text': '#5BE5B5',
          danger: '#EF4444',
          'danger-text': '#F87171',
          warning: '#F59E0B',
          'warning-text': '#FBBF24',
        },
        // v3.0: one accent per game (game picker, sidebar switcher, Riot link, dashboards)
        game: {
          lol: '#C89B3C',
          val: '#FF4655',
          tft: '#E8A33C',
          cs2: '#3E8E8A',
        },
        // Text
        ink: {
          DEFAULT: '#F8FAFC',
          body: '#C9C6E0',
          muted: '#9A97B8',
        },
      },
      borderColor: {
        // `border` alone = the standard 1px card border
        DEFAULT: '#2A2847',
        line: {
          DEFAULT: '#2A2847',
          strong: 'rgba(123, 92, 250, 0.55)',
          subtle: 'rgba(154, 151, 184, 0.16)',
        },
      },
      fontFamily: {
        // Variable fonts from @fontsource-variable (bundled, no network at runtime)
        display: ['"Montserrat Variable"', 'Montserrat', 'system-ui', 'sans-serif'],
        sans: ['"Montserrat Variable"', 'Montserrat', '"Inter Variable"', 'system-ui', 'sans-serif'],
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
        'glow-primary': '0 0 0 1px #7B5CFA, 0 0 40px rgba(123, 92, 250, 0.4)',
        'glow-accent': '0 0 12px 1px rgba(123, 92, 250, 0.4)',
        'glow-success': '0 0 16px rgba(52, 211, 153, 0.25)',
        'card-hover': '0 16px 40px rgba(0, 0, 0, 0.5), 0 0 28px rgba(123, 92, 250, 0.14)',
      },
      backgroundImage: {
        'rs-mark': 'linear-gradient(135deg, #A28CFF, #5B3FE0)',
        'rs-hero': 'linear-gradient(150deg, #2B1F70 0%, #171338 55%, #110F25 100%)',
        'rs-promo': 'linear-gradient(150deg, #2B1F70, #1A1640)',
        'hub-glow':
          'radial-gradient(ellipse 820px 360px at 50% 30%, rgba(123, 92, 250, 0.07), transparent 70%)',
        'strip-glow':
          'linear-gradient(90deg, rgba(123, 92, 250, 0.05), rgba(123, 92, 250, 0.14) 50%, rgba(123, 92, 250, 0.05))',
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
