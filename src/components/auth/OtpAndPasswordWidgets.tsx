import React, { useRef, useState } from 'react';
import { Check, Eye, EyeOff, Lock, X } from 'lucide-react';
import { evaluatePasswordStrength } from '../../utils/security';

interface OtpSixDigitInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function OtpSixDigitInput({ value, onChange, disabled, autoFocus }: OtpSixDigitInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');

  const setDigitAt = (index: number, char: string) => {
    const clean = char.replace(/\D/g, '');
    if (!clean) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join(''));
      return;
    }

    if (clean.length > 1) {
      const pasted = clean.slice(0, 6).padEnd(6, '');
      const merged = Array.from({ length: 6 }, (_, idx) => pasted[idx] ?? '').join('');
      onChange(merged);
      const targetFocus = Math.min(5, clean.length);
      inputRefs.current[targetFocus]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = clean;
    onChange(next.join(''));
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        onChange(next.join(''));
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        onChange(next.join(''));
        inputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (text) {
      e.preventDefault();
      onChange(text);
      inputRefs.current[Math.min(5, text.length - 1)]?.focus();
    }
  };

  return (
    <div className="grid grid-cols-6 gap-2 sm:gap-2.5" role="group" aria-label="6-digit verification code">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && index === 0}
          maxLength={6}
          disabled={disabled}
          aria-label={`Verification digit ${index + 1}`}
          value={digit}
          onChange={(e) => setDigitAt(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          className="h-12 sm:h-14 w-full text-center font-mono text-xl font-bold rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] bg-white dark:bg-[#27272A] text-[#0F172A] dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-[#4F46E5] transition-shadow"
        />
      ))}
    </div>
  );
}

interface PasswordStrengthFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  confirmValue?: string;
  onConfirmChange?: (val: string) => void;
  minLength?: number;
  autoComplete?: string;
}

export function PasswordStrengthField({
  id,
  label,
  value,
  onChange,
  confirmValue,
  onConfirmChange,
  minLength = 12,
  autoComplete = 'new-password',
}: PasswordStrengthFieldProps) {
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const evalRes = evaluatePasswordStrength(value, minLength);

  const barColors: Record<number, string> = {
    0: 'bg-slate-200 dark:bg-zinc-700',
    1: 'bg-[#DC2626]',
    2: 'bg-[#D97706]',
    3: 'bg-[#4F46E5]',
    4: 'bg-[#059669]',
  };

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label htmlFor={id} className="block text-xs font-semibold">
            {label}
          </label>
          {value.length > 0 && (
            <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#A1A1AA]">
              Strength: <span className={evalRes.valid ? 'text-[#059669]' : 'text-[#D97706]'}>{evalRes.label}</span>
            </span>
          )}
        </div>

        <div className="relative">
          <Lock className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA] absolute left-3.5 top-3.5" />
          <input
            id={id}
            type={showPass ? 'text' : 'password'}
            required
            minLength={minLength}
            maxLength={128}
            autoComplete={autoComplete}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={`Minimum ${minLength} characters or passphrase`}
            className="input-field pl-10 pr-11"
          />
          <button
            type="button"
            onClick={() => setShowPass((p) => !p)}
            aria-label={showPass ? 'Hide password' : 'Show password'}
            className="absolute right-2.5 top-1.5 p-2 rounded-lg text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white"
          >
            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        {/* 4-segment meter */}
        <div className="grid grid-cols-4 gap-1.5 mt-2">
          {[1, 2, 3, 4].map((seg) => (
            <div
              key={seg}
              className={`h-1.5 rounded-full transition-colors ${
                value.length > 0 && evalRes.score >= seg ? barColors[evalRes.score] : 'bg-[#E2E8F0] dark:bg-[#3F3F46]'
              }`}
            />
          ))}
        </div>

        <ul className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#64748B] dark:text-[#A1A1AA]">
          <li className="flex items-center gap-1.5">
            {evalRes.checks.minLength ? (
              <Check className="w-3.5 h-3.5 text-[#059669]" />
            ) : (
              <X className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>At least {minLength} characters (15+ ideal)</span>
          </li>
          <li className="flex items-center gap-1.5">
            {evalRes.checks.hasMixedOrPassphrase ? (
              <Check className="w-3.5 h-3.5 text-[#059669]" />
            ) : (
              <X className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>Mixed characters or 16+ passphrase</span>
          </li>
          <li className="flex items-center gap-1.5 sm:col-span-2">
            {evalRes.checks.notCommon ? (
              <Check className="w-3.5 h-3.5 text-[#059669]" />
            ) : (
              <X className="w-3.5 h-3.5 text-[#DC2626]" />
            )}
            <span>Not a common or easily guessed password (64+ char passphrases supported)</span>
          </li>
        </ul>
      </div>

      {confirmValue !== undefined && onConfirmChange && (
        <div>
          <label htmlFor={`${id}-confirm`} className="block text-xs font-semibold mb-1.5">
            Confirm Password
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#64748B] dark:text-[#A1A1AA] absolute left-3.5 top-3.5" />
            <input
              id={`${id}-confirm`}
              type={showConfirm ? 'text' : 'password'}
              required
              minLength={minLength}
              maxLength={128}
              autoComplete="new-password"
              value={confirmValue}
              onChange={(e) => onConfirmChange(e.target.value)}
              placeholder="Re-enter your password"
              className="input-field pl-10 pr-11"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((p) => !p)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
              className="absolute right-2.5 top-1.5 p-2 rounded-lg text-[#64748B] dark:text-[#A1A1AA] hover:text-[#0F172A] dark:hover:text-white"
            >
              {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {confirmValue.length > 0 && confirmValue !== value && (
            <p className="mt-1 text-[11px] text-[#DC2626]">Passwords do not match.</p>
          )}
        </div>
      )}
    </div>
  );
}
