// ---------------------------------------------------------------------------
// GOclinic booking API client.
// All calls go to the ASP.NET Core API. Base URL comes from VITE_API_URL
// (see .env.example); defaults to http://localhost:5000. In Vite dev the
// /api proxy in vite.config.js also works, so relative calls are fine too.
// No fake data lives here — every function hits the real API and surfaces
// HTTP errors (including 409 slot-taken with nearest-slot suggestions)
// to the caller so the UI can show them.
// ---------------------------------------------------------------------------

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '')

// DEMO ONLY (fixed 2026-12-11): the admin endpoints require the X-Api-Key header
// (AdminApiKey in appsettings.json, demo value "demo-admin-key"), but the frontend
// never sent it, so every admin call returned 401 — including Confirm payment,
// the new grace-period setting and Mark No-Show. Admin calls below now send it.
// Replace with the main GOclinic system's own auth before any real use.
const ADMIN_API_KEY = 'demo-admin-key'

/** Error thrown by apiFetch. Carries the HTTP status and the parsed body. */
export class ApiError extends Error {
  constructor(status, message, body = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

function buildUrl(path, params) {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`
  if (!params) return url
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') qs.append(key, String(value))
  })
  const query = qs.toString()
  return query ? `${url}?${query}` : url
}

async function apiFetch(path, { method = 'GET', params, body, isFormData = false, headers = {} } = {}) {
  let response
  try {
    // Admin endpoints live under /api/admin and require X-Api-Key (see ADMIN_API_KEY above).
    const adminHeaders = path.startsWith('/api/admin') ? { 'X-Api-Key': ADMIN_API_KEY } : {}
    response = await fetch(buildUrl(path, params), {
      method,
      headers: isFormData
        ? { ...adminHeaders, ...headers }
        : { 'Content-Type': 'application/json', ...adminHeaders, ...headers },
      body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
    })
  } catch (err) {
    // Network failure / API not running — surface as a readable error.
    throw new ApiError(0, `Could not reach the API at ${API_BASE}. Is the API running? (${err.message})`)
  }

  const contentType = response.headers.get('content-type') || ''
  const parsed = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '')

  if (!response.ok) {
    const message =
      (parsed && typeof parsed === 'object' && (parsed.message || parsed.error || parsed.title)) ||
      (typeof parsed === 'string' && parsed) ||
      `Request failed (${response.status})`
    throw new ApiError(response.status, message, parsed)
  }
  // 204 No Content
  if (response.status === 204) return null
  return parsed
}

export const api = {
  // -- Public booking -------------------------------------------------------
  getDoctors: (clinicId, clinicSlug) => apiFetch('/api/doctors', { params: { clinicId, clinicSlug } }),
  getDoctor: (doctorId) => apiFetch(`/api/doctors/${doctorId}`),
  getDoctorServices: (doctorId) => apiFetch(`/api/doctors/${doctorId}/services`),
  getAvailability: (doctorId, serviceId, date) =>
    apiFetch('/api/availability', { params: { doctorId, serviceId, date } }),
  createBooking: (payload) => apiFetch('/api/bookings', { method: 'POST', body: payload }),
  getBooking: (bookingId) => apiFetch(`/api/bookings/${bookingId}`),
  /** Multipart upload: { reference, amount, screenshot: File, nationalId } */
  submitPayment: (bookingId, formData) =>
    apiFetch(`/api/bookings/${bookingId}/payment`, { method: 'POST', body: formData, isFormData: true }),
  /** No-show rebook with a confirmed payment's credit: { reference, nationalId, doctorId, serviceId, startUtc } */
  rebook: (payload) => apiFetch('/api/bookings/rebook', { method: 'POST', body: payload }),

  // -- Doctor admin: services ----------------------------------------------
  getAdminServices: (doctorId) =>
    apiFetch('/api/admin/services', { params: doctorId ? { doctorId } : undefined }),
  createService: (payload) => apiFetch('/api/admin/services', { method: 'POST', body: payload }),
  updateService: (id, payload) => apiFetch(`/api/admin/services/${id}`, { method: 'PUT', body: payload }),
  deleteService: (id) => apiFetch(`/api/admin/services/${id}`, { method: 'DELETE' }),

  // -- Doctor admin: schedule ----------------------------------------------
  // NOTE (fixed 2026-12-11): the PUT route lives in AdminController, i.e.
  // /api/admin/doctors/{id}/schedule — the old /api/doctors/... URL returned 404,
  // so saving a schedule from the admin page never worked.
  getSchedule: (doctorId) => apiFetch(`/api/doctors/${doctorId}/schedule`),
  updateSchedule: (doctorId, payload) =>
    apiFetch(`/api/admin/doctors/${doctorId}/schedule`, { method: 'PUT', body: payload }),

  // -- Doctor admin: no-show grace period ----------------------------------
  getDoctorSettings: (doctorId) => apiFetch(`/api/admin/doctors/${doctorId}/settings`),
  updateGracePeriod: (doctorId, gracePeriodMinutes) =>
    apiFetch(`/api/admin/doctors/${doctorId}/grace-period`, { method: 'PUT', body: { gracePeriodMinutes } }),
  markNoShow: (bookingId) =>
    apiFetch(`/api/admin/appointments/${bookingId}/no-show`, { method: 'POST' }),

  // -- Doctor admin: clinic settings ---------------------------------------
  getClinicSettings: (clinicId) => apiFetch(`/api/admin/clinics/${clinicId}/settings`),
  updateClinicSettings: (clinicId, payload) =>
    apiFetch(`/api/admin/clinics/${clinicId}/settings`, { method: 'PUT', body: payload }),

  // -- Doctor admin: payments / appointments / finance ---------------------
  getPendingPayments: () => apiFetch('/api/admin/payments/pending'),
  confirmPayment: (paymentId) => apiFetch(`/api/admin/payments/${paymentId}/confirm`, { method: 'POST' }),
  rejectPayment: (paymentId, reason) =>
    apiFetch(`/api/admin/payments/${paymentId}/reject`, { method: 'POST', body: { reason } }),
  getAppointments: (doctorId, date) =>
    apiFetch('/api/admin/appointments', { params: { doctorId, date } }),
  getFinance: (from, to) => apiFetch('/api/admin/finance', { params: { from, to } }),
}

/**
 * Parse a date/time coming from the API.
 * Every API date-time is UTC, but values read back from SQL Server are
 * serialized without the trailing "Z" (EF returns DateTimeKind.Unspecified),
 * so a bare `new Date("2026-12-13T13:30:00")` would be read as local time
 * and shown 3 hours early in Amman. Treat a zone-less date-time as UTC.
 * A date-only value (YYYY-MM-DD, e.g. a holiday) stays a plain calendar date.
 */
export function parseApiDateTime(value) {
  if (typeof value === 'string') {
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return new Date(`${value}Z`)
  }
  return new Date(value)
}

/** Format an ISO date (or YYYY-MM-DD) as DD/MM/YYYY — the house format. */
export function formatDate(value) {
  if (!value) return '—'
  const d = parseApiDateTime(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}/${d.getFullYear()}`
}

/** Format an ISO date-time as DD/MM/YYYY HH:MM (clinic-local time). */
export function formatDateTime(value) {
  if (!value) return '—'
  const d = parseApiDateTime(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${min}`
}

/** Format a number as money with the clinic currency (default JOD). */
export function formatMoney(amount, currency = 'JOD') {
  if (amount === null || amount === undefined || amount === '') return '—'
  const n = Number(amount)
  if (Number.isNaN(n)) return String(amount)
  return `${n.toFixed(2)} ${currency}`
}

/** Seconds remaining until an ISO timestamp; never below 0. */
export function secondsUntil(iso) {
  if (!iso) return 0
  return Math.max(0, Math.floor((parseApiDateTime(iso).getTime() - Date.now()) / 1000))
}

/** "MM:SS" countdown string. */
export function formatCountdown(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Today's date as YYYY-MM-DD (for <input type="date">). */
export function todayIsoDate() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Build an ISO UTC timestamp from a YYYY-MM-DD date and an HH:MM time. */
export function toStartUtc(date, time) {
  return new Date(`${date}T${time}:00`).toISOString()
}
