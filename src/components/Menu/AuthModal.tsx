import React, { useEffect, useState } from 'react';
import { PROFILE_AVATARS } from '../../data/achievements';
import {
  importProfileTransferCode,
  switchToGuestAccount,
} from '../../engine/profileManager';
import type { UserAccountProfile } from '../../engine/types';
import { useI18n } from '../../i18n/useI18n';
import {
  deleteCloudAccount,
  IDENTITY_COOLDOWN_MS,
  isCloudAuthConfigured,
  requestPasswordResetEmail,
  signInWithEmail,
  signOutCloudAccount,
  signUpWithEmail,
  updateAccountPassword,
  updateCloudIdentity,
  type CloudAuthModalMode,
} from '../../network/authManager';
import { evaluatePasswordStrength } from '../../utils/profanityFilter';
import { LanguageSwitcher } from '../HUD/LanguageSwitcher';
import { LegalModal } from './LegalAndReportModal';

interface AuthModalProps {
  currentProfile: UserAccountProfile;
  initialMode?: CloudAuthModalMode;
  onAuthenticated: (profile: UserAccountProfile) => void;
  onClose: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  currentProfile,
  initialMode,
  onAuthenticated,
  onClose,
}) => {
  const { lang, t } = useI18n();
  const en = lang === 'en';
  const cloudEnabled = isCloudAuthConfigured();
  const defaultMode: CloudAuthModalMode =
    initialMode ??
    (!currentProfile.isGuest && currentProfile.isCloudVerified ? 'settings' : 'login');

  const [mode, setMode] = useState<CloudAuthModalMode | 'import'>(defaultMode);
  const [email, setEmail] = useState(currentProfile.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [nick, setNick] = useState(currentProfile.isGuest ? '' : currentProfile.nick);
  const [companyName, setCompanyName] = useState(
    currentProfile.companyName ?? 'Dominion Capital S.A.'
  );
  const [avatar, setAvatar] = useState(currentProfile.avatar || PROFILE_AVATARS[0]);
  const [transferCode, setTransferCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [showLegal, setShowLegal] = useState(false);
  const [acceptedLegalAndAge, setAcceptedLegalAndAge] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!currentProfile.lastIdentityChangeAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [currentProfile.lastIdentityChangeAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (showLegal) setShowLegal(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, showLegal]);

  const strengthTarget =
    mode === 'register' ? password : mode === 'set_new_password' ? newPassword : newPassword;
  const pwStrength = evaluatePasswordStrength(strengthTarget);
  const strengthLabelMap = {
    weak: t('auth.pwWeak'),
    fair: t('auth.pwFair'),
    good: t('auth.pwGood'),
    strong: t('auth.pwStrong'),
  };
  const strengthColorMap = [
    'bg-rose-500',
    'bg-rose-500',
    'bg-amber-400',
    'bg-sky-400',
    'bg-emerald-400',
  ];

  const cooldownRemainingSec = currentProfile.lastIdentityChangeAt
    ? Math.max(
        0,
        Math.ceil(
          (IDENTITY_COOLDOWN_MS - (nowMs - currentProfile.lastIdentityChangeAt)) / 1000
        )
      )
    : 0;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await signInWithEmail({ email, password });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t('auth.loginError'));
      return;
    }
    if (res.profile) {
      onAuthenticated(res.profile);
    }
    onClose();
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    if (password !== confirmPassword) {
      setError(en ? 'Passwords do not match.' : 'Hasła nie są identyczne.');
      return;
    }
    if (!acceptedLegalAndAge) {
      setError(t('auth.acceptLegalAgeRequired'));
      return;
    }
    setBusy(true);
    const res = await signUpWithEmail({
      email,
      password,
      nickname: nick,
      companyName,
      avatar,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t('auth.registerError'));
      return;
    }
    if (res.profile) {
      onAuthenticated(res.profile);
      onClose();
      return;
    }
    setNotice(res.message ?? t('auth.confirmEmailNotice'));
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await requestPasswordResetEmail(email);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t('auth.resetError'));
      return;
    }
    setNotice(res.message ?? t('auth.resetSent'));
  };

  const handleSetNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setError(en ? 'Passwords do not match.' : 'Hasła nie są identyczne.');
      return;
    }
    setBusy(true);
    const res = await updateAccountPassword(newPassword);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t('auth.resetError'));
      return;
    }
    setNotice(res.message ?? t('auth.passwordUpdated'));
    setNewPassword('');
    setConfirmPassword('');
    setTimeout(() => onClose(), 1200);
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await updateCloudIdentity({
      nickname: nick,
      companyName,
      avatar,
    });
    setBusy(false);
    if (!res.ok || !res.profile) {
      setError(res.error ?? t('auth.updateError'));
      return;
    }
    onAuthenticated(res.profile);
    setNotice(res.message ?? t('auth.updatedOk'));
  };

  const handleChangePasswordInsideSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const res = await updateAccountPassword(newPassword);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? t('auth.resetError'));
      return;
    }
    setNewPassword('');
    setNotice(res.message ?? t('auth.passwordUpdated'));
  };

  const handleLogout = async () => {
    setBusy(true);
    const guest = await signOutCloudAccount();
    setBusy(false);
    onAuthenticated(guest);
    onClose();
  };

  const handleDeleteAccount = async () => {
    if (!confirmDeleteStep) {
      setConfirmDeleteStep(true);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await deleteCloudAccount();
    setBusy(false);
    if (!res.ok || !res.profile) {
      setError(res.error ?? t('auth.deleteError'));
      return;
    }
    onAuthenticated(res.profile);
    onClose();
  };

  const handleImport = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = importProfileTransferCode(transferCode);
    if (!res.ok || !res.profile) {
      setError(res.error ?? t('auth.importError'));
      return;
    }
    onAuthenticated(res.profile);
    onClose();
  };

  const renderStrengthMeter = (pw: string) => {
    if (!pw) return null;
    return (
      <div className="space-y-1 pt-1">
        <div className="grid grid-cols-4 gap-1">
          {[1, 2, 3, 4].map((step) => (
            <div
              key={step}
              className={`h-1.5 rounded-full transition-colors ${
                pwStrength.score >= step ? strengthColorMap[pwStrength.score] : 'bg-slate-800'
              }`}
            />
          ))}
        </div>
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-slate-400">
            {t('auth.pwStrengthLabel')}:{' '}
            <strong className="text-slate-200">{strengthLabelMap[pwStrength.labelKey]}</strong>
          </span>
          <span className={pwStrength.meetsMinLength ? 'text-emerald-400' : 'text-rose-400'}>
            {t('auth.pwMin8')}
          </span>
        </div>
      </div>
    );
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-[#111827] border border-[#243044] p-5 md:p-6 shadow-2xl space-y-4 my-auto">
          <div className="flex items-center justify-between border-b border-[#243044] pb-3 gap-2">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <span>🔐 {t('auth.title')}</span>
                {currentProfile.isCloudVerified && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-mono">
                    ☁️ CLOUD
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {t('auth.activeLine', { nick: currentProfile.nick, level: currentProfile.level })}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <LanguageSwitcher compact />
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-lg bg-[#1c2434] text-slate-300 hover:text-white flex items-center justify-center"
              >
                ✕
              </button>
            </div>
          </div>

          {!cloudEnabled && (
            <div className="p-2.5 rounded-lg bg-amber-950/35 border border-amber-500/45 text-[11px] text-amber-200">
              ⚠️ {t('auth.offlineConfigWarn')}
            </div>
          )}

          {mode !== 'set_new_password' && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              {!currentProfile.isCloudVerified ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`flex-1 py-2 px-2 rounded-lg font-semibold border whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-400'
                    }`}
                  >
                    {t('auth.tabLogin')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`flex-1 py-2 px-2 rounded-lg font-semibold border whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-400'
                    }`}
                  >
                    {t('auth.tabRegister')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('import');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`py-2 px-2.5 rounded-lg font-semibold border whitespace-nowrap ${
                      mode === 'import'
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-400'
                    }`}
                  >
                    {t('auth.tabImport')}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('settings');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`flex-1 py-2 px-3 rounded-lg font-semibold border ${
                      mode === 'settings'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-400'
                    }`}
                  >
                    ⚙️ {t('auth.tabSettings')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('import');
                      setError(null);
                      setNotice(null);
                    }}
                    className={`py-2 px-3 rounded-lg font-semibold border ${
                      mode === 'import'
                        ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                        : 'bg-[#0b0f17] border-[#243044] text-slate-400'
                    }`}
                  >
                    {t('auth.tabImport')}
                  </button>
                </>
              )}
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-950/45 border border-rose-500/50 text-xs text-rose-200">
              ⚠️ {error}
            </div>
          )}
          {notice && (
            <div className="p-2.5 rounded-lg bg-emerald-950/45 border border-emerald-500/50 text-xs text-emerald-200">
              ✅ {notice}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.emailLabel')}</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ceo@company.com"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-400">{t('auth.passwordLabel')}</label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setNotice(null);
                    }}
                    className="text-[11px] text-sky-400 hover:underline"
                  >
                    {t('auth.forgotPasswordLink')}
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold text-sm"
              >
                {busy ? t('common.loading') : t('auth.loginSubmit')}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.emailLabel')}</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ceo@company.com"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">{t('auth.nickLabel')}</label>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={nick}
                    onChange={(e) => setNick(e.target.value)}
                    placeholder={t('auth.registerNickPlaceholder')}
                    className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">{t('auth.companyLabel')}</label>
                  <input
                    type="text"
                    required
                    maxLength={36}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Dominion Capital S.A."
                    className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.passwordLabel')}</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
                {renderStrengthMeter(password)}
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.confirmPasswordLabel')}</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.avatarLabel')}</label>
                <div className="flex flex-wrap gap-1.5">
                  {PROFILE_AVATARS.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setAvatar(av)}
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center text-base ${
                        avatar === av
                          ? 'bg-emerald-500/20 border-emerald-400'
                          : 'bg-[#0b0f17] border-[#243044]'
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#0b0f17] border border-[#243044] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedLegalAndAge}
                  onChange={(e) => {
                    setAcceptedLegalAndAge(e.target.checked);
                    if (e.target.checked && error === t('auth.acceptLegalAgeRequired')) {
                      setError(null);
                    }
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-600 bg-[#111827] text-emerald-500 focus:ring-emerald-400"
                />
                <span className="text-[11px] text-slate-300 leading-snug">
                  {t('auth.acceptLegalAgePrefix')}
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.preventDefault();
                      setShowLegal(true);
                    }}
                    className="text-sky-400 hover:text-sky-300 underline font-semibold"
                  >
                    {t('auth.acceptLegalAgeLink')}
                  </button>
                  {t('auth.acceptLegalAgeSuffix')}
                </span>
              </label>
              <button
                type="submit"
                disabled={busy || !acceptedLegalAndAge}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm"
              >
                {busy ? t('common.loading') : t('auth.registerSubmit')}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-3 text-xs">
              <p className="text-slate-300 leading-relaxed">{t('auth.forgotDesc')}</p>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.emailLabel')}</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ceo@company.com"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-sm"
              >
                {busy ? t('common.loading') : t('auth.sendResetBtn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="w-full py-2 rounded-xl bg-[#0b0f17] border border-[#243044] text-slate-300 font-semibold"
              >
                {t('common.back')}
              </button>
            </form>
          )}

          {mode === 'set_new_password' && (
            <form onSubmit={handleSetNewPassword} className="space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-sky-950/35 border border-sky-500/40 text-sky-200">
                🔑 {t('auth.recoveryBanner')}
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.newPasswordLabel')}</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
                {renderStrengthMeter(newPassword)}
              </div>
              <div>
                <label className="block text-slate-400 mb-1">{t('auth.confirmPasswordLabel')}</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm"
              >
                {busy ? t('common.loading') : t('auth.saveNewPasswordBtn')}
              </button>
            </form>
          )}

          {mode === 'settings' && (
            <div className="space-y-4 text-xs">
              <form onSubmit={handleSaveIdentity} className="space-y-2.5 p-3 rounded-xl bg-[#0b0f17] border border-[#243044]">
                <div className="font-bold text-slate-200">🪪 {t('auth.identityHeading')}</div>
                <div>
                  <label className="block text-slate-400 mb-1">{t('auth.nickLabel')}</label>
                  <input
                    type="text"
                    maxLength={24}
                    value={nick}
                    onChange={(e) => setNick(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">{t('auth.companyLabel')}</label>
                  <input
                    type="text"
                    maxLength={36}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {PROFILE_AVATARS.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setAvatar(av)}
                      className={`w-7 h-7 rounded border flex items-center justify-center text-sm ${
                        avatar === av
                          ? 'bg-emerald-500/20 border-emerald-400'
                          : 'bg-[#111827] border-[#243044]'
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
                {cooldownRemainingSec > 0 && (
                  <div className="text-[10px] text-amber-300">
                    ⏳ {t('auth.cooldownNote', { sec: cooldownRemainingSec })}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold"
                >
                  {t('auth.saveIdentityBtn')}
                </button>
              </form>

              <form onSubmit={handleChangePasswordInsideSettings} className="space-y-2 p-3 rounded-xl bg-[#0b0f17] border border-[#243044]">
                <div className="font-bold text-slate-200">🔑 {t('auth.changePwHeading')}</div>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t('auth.newPasswordLabel')}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#111827] border border-[#243044] text-slate-100"
                />
                {renderStrengthMeter(newPassword)}
                <button
                  type="submit"
                  disabled={busy || newPassword.length < 8}
                  className="w-full py-2 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-45 text-white font-bold"
                >
                  {t('auth.saveNewPasswordBtn')}
                </button>
              </form>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleLogout}
                  className="py-2 rounded-xl bg-[#182235] hover:bg-[#22304a] border border-[#2d3b52] text-slate-200 font-semibold"
                >
                  🚪 {t('auth.logoutBtn')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDeleteAccount}
                  className={`py-2 rounded-xl border font-semibold ${
                    confirmDeleteStep
                      ? 'bg-rose-600 border-rose-400 text-white'
                      : 'bg-rose-950/35 border-rose-500/40 text-rose-300 hover:bg-rose-900/45'
                  }`}
                >
                  {confirmDeleteStep ? `⚠️ ${t('auth.deleteConfirmBtn')}` : `🗑️ ${t('auth.deleteAccountBtn')}`}
                </button>
              </div>
            </div>
          )}

          {mode === 'import' && (
            <form onSubmit={handleImport} className="space-y-3 text-xs">
              <p className="text-[11px] text-slate-400 leading-relaxed">{t('auth.importDesc')}</p>
              <textarea
                rows={4}
                value={transferCode}
                onChange={(e) => setTransferCode(e.target.value)}
                placeholder="MDPROF1:eyJpZCI6..."
                className="w-full px-3 py-2 rounded-lg bg-[#0b0f17] border border-[#243044] text-slate-100 font-mono text-[11px]"
              />
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm"
              >
                {t('auth.importSubmit')}
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-[#1e293b] flex flex-wrap items-center justify-between gap-2">
            {!currentProfile.isGuest ? (
              <button
                type="button"
                onClick={() => {
                  const g = switchToGuestAccount();
                  onAuthenticated(g);
                  onClose();
                }}
                className="text-[11px] text-slate-400 hover:text-slate-200 underline"
              >
                {t('auth.switchGuest')}
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">{t('auth.guestOfflineNote')}</span>
            )}
            <button
              type="button"
              onClick={() => setShowLegal(true)}
              className="text-[11px] text-sky-400 hover:underline"
            >
              📜 {t('legal.shortLink')}
            </button>
          </div>
        </div>
      </div>

      {showLegal && <LegalModal onClose={() => setShowLegal(false)} />}
    </>
  );
};
