import { useState } from 'react';
import {
  Sun,
  Moon,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  Home,
  User,
  Database,
  KeyRound,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import BrandLogo from './BrandLogo';
import {
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  requestPasswordReset,
  getRememberMe,
  isFirebaseConfigured,
} from '../services/firebase';

export default function LoginPage({ onLogin, onGoHome }) {
  const { isDark, toggleTheme } = useTheme();

  // Auth screen mode: 'signin' | 'signup' | 'forgot'
  const [authType, setAuthType] = useState('signin');

  // Form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => getRememberMe());

  // Status & feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const isCloudConnected = isFirebaseConfigured();

  const switchMode = (nextMode) => {
    setAuthType(nextMode);
    setError('');
    setSuccessMessage('');
  };

  // Main login / signup / reset submission
  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    setSuccessMessage('');

    const cleanEmail = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      setError('Please provide a valid email address.');
      return;
    }

    // 1. Forgot Password -> send Firebase reset email
    if (authType === 'forgot') {
      setIsSubmitting(true);
      try {
        const { sent, error: resetErr } = await requestPasswordReset(cleanEmail);
        if (!sent || resetErr) {
          setError(resetErr || 'Could not send password reset email.');
          return;
        }
        setSuccessMessage(
          `Password reset link sent to ${cleanEmail}. Check your inbox (and spam folder).`
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // 2. Sign Up
    if (authType === 'signup') {
      if (!fullName.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (!password || password.length < 6) {
        setError('Password must contain at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please re-enter.');
        return;
      }

      setIsSubmitting(true);
      try {
        const { user, error: authError } = await signUpWithEmail(
          cleanEmail,
          password,
          fullName.trim(),
          rememberMe
        );

        if (authError || !user) {
          setError(authError || 'Registration failed.');
          return;
        }

        setSuccessMessage(
          isCloudConnected
            ? 'Account created with Firebase! Opening Deal Studio...'
            : 'Account created in SQLite Database! Opening Deal Studio...'
        );
        setTimeout(() => {
          onLogin(user, { rememberMe });
        }, 450);
      } catch (err) {
        setError(err.message || 'Registration failed');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // 3. Sign In
    if (!password || password.length < 6) {
      setError('Password must contain at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { user, error: authError } = await signInWithEmail(cleanEmail, password, rememberMe);
      if (authError || !user) {
        setError(authError || 'Invalid email or password.');
        return;
      }

      setSuccessMessage('Signed in! Entering Deal Studio...');
      setTimeout(() => {
        onLogin(user, { rememberMe });
      }, 400);
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Real Google OAuth via Firebase Popup / Redirect
  const handleGoogleLogin = async () => {
    setError('');
    setSuccessMessage('');
    setIsSubmitting(true);
    try {
      const { user, redirecting, error: oauthErr } = await signInWithGoogle(rememberMe);
      if (oauthErr) {
        setError(oauthErr);
        return;
      }
      if (redirecting) return;
      if (user) {
        setSuccessMessage('Signed in with Google! Entering Deal Studio...');
        setTimeout(() => {
          onLogin(user, { rememberMe });
        }, 350);
      }
    } catch (err) {
      setError(err.message || 'Could not start Google sign-in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={`min-h-screen w-full flex flex-col justify-between p-4 sm:p-6 transition-colors duration-200 relative overflow-hidden font-sans ${
        isDark ? 'bg-[#0A102E] text-white' : 'bg-[#F4F7FC] text-[#0E153A]'
      }`}
    >
      {/* ── Ambient Glows ── */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[850px] h-[380px] rounded-full blur-[140px] pointer-events-none opacity-35"
        style={{ background: 'radial-gradient(circle, #EE2A54 0%, #1CD4A3 55%, transparent 80%)' }}
      />

      {/* ── Top Bar ── */}
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between z-10 py-2">
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-3 cursor-pointer group bg-transparent border-0 p-0 text-left outline-none"
        >
          <BrandLogo className="w-8 h-8" />
          <div className="flex flex-col">
            <span
              className={`text-sm font-extrabold tracking-tight leading-tight group-hover:text-indigo-400 transition-colors ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              Negotiation<span className="text-indigo-500">AI</span>
            </span>
            <span className={`text-[9px] uppercase tracking-widest font-bold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Autonomous Simulator
            </span>
          </div>
        </button>

        <div className="flex items-center gap-3">
          <span
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border bg-[#1CD4A3]/15 text-[#1CD4A3] border-[#1CD4A3]/40"
          >
            <Database className="w-3.5 h-3.5" />
            {isCloudConnected ? 'Firebase Auth Connected' : 'SQLite Database Connected'}
          </span>

          <button
            type="button"
            onClick={onGoHome}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
              isDark ? 'border-slate-800 bg-slate-900/80 text-slate-300 hover:text-white' : 'border-slate-200 bg-white text-slate-700 hover:text-slate-900'
            }`}
          >
            <Home className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              isDark ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-slate-100 text-slate-700'
            }`}
            title="Toggle Bright/Dark Mode"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-500" />}
          </button>
        </div>
      </header>

      {/* ── Main Auth Card ── */}
      <main className="w-full max-w-md mx-auto my-auto z-10 py-6">
        <div
          className={`liquid-glass rounded-2xl border p-7 sm:p-9 transition-all duration-200 ${
            isDark
              ? 'bg-[#131B4B]/85 border-white/15 shadow-2xl shadow-black/60'
              : 'bg-white/95 border-[#0E153A]/15 shadow-xl'
          }`}
        >
          {/* Header */}
          <div className="text-center mb-6">
            <div className="flex justify-center mb-3">
              <BrandLogo className="w-12 h-12" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight mb-1">
              {authType === 'signup'
                ? 'Create an account'
                : authType === 'forgot'
                ? 'Reset your password'
                : 'Sign in to your account'}
            </h1>
            <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {authType === 'signup'
                ? isCloudConnected
                  ? 'Register with Firebase to save and analyze negotiations'
                  : 'Create a local database account to save and analyze negotiations'
                : authType === 'forgot'
                ? 'Enter your registered email to receive a password reset link'
                : 'Access the Autonomous Multi-Agent Negotiation Simulator'}
            </p>
          </div>

          {/* Primary Sign In vs Sign Up Tabs */}
          {(authType === 'signin' || authType === 'signup') && (
            <div
              className={`grid grid-cols-2 p-1 rounded-xl mb-5 border ${
                isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className={`py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  authType === 'signin'
                    ? 'bg-[#EE2A54] text-white shadow-sm'
                    : isDark
                    ? 'text-[#A3B3D9] hover:text-white'
                    : 'text-[#0E153A]/70 hover:text-[#0E153A]'
                }`}
              >
                <span>Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  authType === 'signup'
                    ? 'bg-[#EE2A54] text-white shadow-sm'
                    : isDark
                    ? 'text-[#A3B3D9] hover:text-white'
                    : 'text-[#0E153A]/70 hover:text-[#0E153A]'
                }`}
              >
                <span>Create Account</span>
              </button>
            </div>
          )}

          {/* Feedback Banners */}
          {error && (
            <div className="p-3 mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3 mb-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Full Name for Sign Up */}
            {authType === 'signup' && (
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Full Name
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setError('');
                    }}
                    placeholder="Alex Morgan"
                    required
                    className={`w-full pl-10 pr-4 py-2.5 rounded-xl text-xs sm:text-sm outline-none transition-all border ${
                      isDark
                        ? 'bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500'
                        : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'
                    }`}
                  />
                </div>
              </div>
            )}

            {/* Email Field */}
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                  }}
                  placeholder="name@organization.com"
                  required
                  className={`w-full pl-10 pr-4 py-2.5 rounded-xl text-xs sm:text-sm outline-none transition-all border ${
                    isDark
                      ? 'bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500'
                      : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'
                  }`}
                />
              </div>
            </div>

            {/* Password Field */}
            {authType !== 'forgot' && (
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError('');
                    }}
                    placeholder={authType === 'signup' ? 'Create a secure password (min 6 chars)' : 'Enter your password'}
                    required
                    className={`w-full pl-10 pr-10 py-2.5 rounded-xl text-xs sm:text-sm outline-none transition-all border ${
                      isDark
                        ? 'bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500'
                        : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-200 cursor-pointer"
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* Confirm Password (Sign Up only) */}
            {authType === 'signup' && (
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  Confirm Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setError('');
                    }}
                    placeholder="Repeat your password"
                    required
                    className={`w-full pl-10 pr-4 py-2.5 rounded-xl text-xs sm:text-sm outline-none transition-all border ${
                      isDark
                        ? 'bg-slate-950/90 border-slate-800 text-white placeholder-slate-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500'
                        : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'
                    }`}
                  />
                </div>
              </div>
            )}

            {/* Forgot Password & Remember Me (Sign In only) */}
            {authType === 'signin' && (
              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-indigo-500 hover:text-indigo-400 font-semibold cursor-pointer"
                >
                  Forgot Password?
                </button>

                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                  <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>Remember me</span>
                </label>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 rounded-xl font-bold text-sm text-white bg-[#EE2A54] hover:bg-[#d62249] transition-all shadow-[0_6px_20px_rgba(238,42,84,0.4)] cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {authType === 'forgot' ? (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>{isSubmitting ? 'Sending reset link...' : 'Send Reset Link'}</span>
                </>
              ) : (
                <>
                  <span>{authType === 'signup' ? 'Create Free Account' : 'Sign In & Enter Arena'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {authType === 'forgot' && (
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className={`w-full py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  isDark ? 'text-slate-300 hover:text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            )}
          </form>

          {/* Google OAuth (Sign In & Sign Up) */}
          {(authType === 'signin' || authType === 'signup') && (
            <>
              <div className="relative flex items-center justify-center my-5">
                <div className={`w-full border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
                <span
                  className={`absolute px-3 text-[11px] font-bold uppercase tracking-wider ${
                    isDark ? 'bg-slate-900 text-slate-500' : 'bg-white text-slate-400'
                  }`}
                >
                  OR
                </span>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleGoogleLogin}
                className={`w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-semibold border transition-all duration-200 cursor-pointer shadow-sm disabled:opacity-50 ${
                  isDark
                    ? 'bg-slate-950/80 hover:bg-slate-900 border-slate-800 text-slate-200'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.36 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.36 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
            </>
          )}

          {/* Switch between Sign In and Sign Up */}
          {(authType === 'signin' || authType === 'signup') && (
            <div
              className={`mt-6 pt-5 border-t text-center text-xs flex items-center justify-center gap-2 ${
                isDark ? 'border-slate-800/80 text-slate-400' : 'border-slate-200 text-slate-600'
              }`}
            >
              {authType === 'signin' ? (
                <>
                  <span>Don&apos;t have an account?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-bold text-indigo-500 hover:text-indigo-400 transition-colors cursor-pointer"
                  >
                    Sign up free
                  </button>
                </>
              ) : (
                <>
                  <span>Already registered?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="font-bold text-indigo-500 hover:text-indigo-400 transition-colors cursor-pointer"
                  >
                    Sign in here
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* ── Footer ── */}
      <footer className="w-full max-w-5xl mx-auto text-center z-10 py-3">
        <p className="text-[11px] text-slate-500">
          Autonomous Multi-Agent Negotiation Simulator ·{' '}
          {isCloudConnected ? 'Firebase Authentication' : 'Local SQLite Authentication'}
        </p>
      </footer>
    </div>
  );
}
