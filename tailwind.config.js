/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        primary: {
          DEFAULT: '#4F46E5',
          50: '#EEF2FF',
          100: '#E0E7FF',
          400: '#818CF8',
          500: '#6366F1',
          600: '#4F46E5',
          700: '#4338CA',
        },
        accent: '#818CF8',
        present: '#059669',
        absent: '#DC2626',
        warning: '#D97706',
        surface: {
          bg: '#F8FAFC',
          card: '#FFFFFF',
          border: '#E2E8F0',
          darkBg: '#09090B',
          darkCard: '#18181B',
          darkElevated: '#27272A',
          darkBorder: '#3F3F46',
        },
        ink: {
          DEFAULT: '#0F172A',
          muted: '#64748B',
          dark: '#FAFAFA',
          darkMuted: '#A1A1AA',
        },
      },
      boxShadow: {
        soft: '0 1px 2px 0 rgba(15, 23, 42, 0.05)',
        card: '0 4px 16px -2px rgba(15, 23, 42, 0.07)',
      },
    },
  },
  plugins: [],
};
