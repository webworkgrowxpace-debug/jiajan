import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from './api'

const AuthContext = createContext(null)

const postAuth = (body) => api('/api/auth', { body, retries: 0 })

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [otpWays, setOtpWays] = useState({ email: false, phone: false }) // where a new customer can get the code

  const refresh = useCallback(async () => {
    try {
      const data = await api('/api/auth')
      setUser(data.user || null)
      if (data.otp) setOtpWays(data.otp)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const signup = useCallback(async (fields) => {
    const data = await postAuth({ action: 'signup', ...fields })
    if (data.user) setUser(data.user)
    return data // { needsCode } when a code was sent to the email or the number first
  }, [])

  const login = useCallback(async ({ email, password }) => {
    const data = await postAuth({ action: 'login', email, password })
    setUser(data.user)
    return data.user
  }, [])

  const sendWhatsAppOtp = useCallback(async (phone) => {
    return postAuth({ action: 'send-whatsapp-otp', phone })
  }, [])

  const verifyWhatsAppOtp = useCallback(async ({ phone, otp, fullName }) => {
    const data = await postAuth({ action: 'verify-whatsapp-otp', phone, otp, fullName })
    setUser(data.user)
    return data.user
  }, [])

  const logout = useCallback(async () => {
    await postAuth({ action: 'logout' })
    setUser(null)
  }, [])

  const updateProfile = useCallback(async (fields) => {
    const data = await postAuth({ action: 'profile', ...fields })
    setUser(data.user)
    return data.user
  }, [])

  const saveAddress = useCallback(async (fields) => {
    const data = await postAuth({ action: 'save-address', ...fields })
    setUser(data.user)
    return data.user
  }, [])

  const deleteAddress = useCallback(async (id) => {
    const data = await postAuth({ action: 'delete-address', id })
    setUser(data.user)
    return data.user
  }, [])

  const setDefaultAddress = useCallback(async (id) => {
    const data = await postAuth({ action: 'set-default-address', id })
    setUser(data.user)
    return data.user
  }, [])

  const value = useMemo(
    () => ({
      user,
      isAdmin: user?.role === 'admin',
      loading,
      otpWays,
      signup,
      login,
      sendWhatsAppOtp,
      verifyWhatsAppOtp,
      logout,
      updateProfile,
      saveAddress,
      deleteAddress,
      setDefaultAddress,
      refresh,
    }),
    [user, loading, otpWays, signup, login, sendWhatsAppOtp, verifyWhatsAppOtp, logout, updateProfile, saveAddress, deleteAddress, setDefaultAddress, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
