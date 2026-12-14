import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, formatDate, formatDateTime, formatMoney, todayIsoDate } from '../api.js'
import { DAYS } from '../i18n.js'

const EMPTY_SERVICE = { id: null, name: '', type: '', price: '', durationMinutes: 30 }
const DEFAULT_SCHEDULE = () => ({
  workingDays: {
    sunday: { enabled: true, start: '09:00', end: '17:00' },
    monday: { enabled: true, start: '09:00', end: '17:00' },
    tuesday: { enabled: true, start: '09:00', end: '17:00' },
    wednesday: { enabled: true, start: '09:00', end: '17:00' },
    thursday: { enabled: true, start: '09:00', end: '17:00' },
    friday: { enabled: false, start: '09:00', end: '17:00' },
    saturday: { enabled: false, start: '09:00', end: '17:00' },
  },
  maxPerDay: 20,
  maxPerMonth: 400,
  holidays: [],
  breaks: [],
})

function normalizeSchedule(raw) {
  if (!raw) return DEFAULT_SCHEDULE()
  const base = DEFAULT_SCHEDULE()
  const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  // API shape: { days: [{ dayOfWeek, isWorkingDay, startTime, endTime, maxPerDay }],
  //   holidays: [{ date: 'dd/MM/yyyy', reason }], breaks: [{ dayOfWeek, start, end }] }.
  // DayOfWeek follows .NET: 0 = Sunday … 6 = Saturday.
  if (Array.isArray(raw.days)) {
    raw.days.forEach((d) => {
      const key = dayKeys[d.dayOfWeek]
      if (key && base.workingDays[key]) {
        base.workingDays[key] = {
          enabled: d.isWorkingDay !== false,
          start: d.startTime || '09:00',
          end: d.endTime || '17:00',
        }
      }
    })
    const firstMax = raw.days.find((d) => d.maxPerDay !== undefined && d.maxPerDay !== null)
    if (firstMax) base.maxPerDay = firstMax.maxPerDay
  } else if (Array.isArray(raw.workingDays)) {
    raw.workingDays.forEach((d) => {
      const key = String(d.day || d.name || '').toLowerCase()
      if (base.workingDays[key]) {
        base.workingDays[key] = {
          enabled: d.enabled !== false && d.working !== false,
          start: d.start || d.startTime || '09:00',
          end: d.end || d.endTime || '17:00',
        }
      }
    })
  } else if (raw.workingDays && typeof raw.workingDays === 'object') {
    Object.entries(raw.workingDays).forEach(([key, v]) => {
      const k = key.toLowerCase()
      if (base.workingDays[k]) {
        base.workingDays[k] = {
          enabled: v.enabled !== false && v.working !== false,
          start: v.start || v.startTime || '09:00',
          end: v.end || v.endTime || '17:00',
        }
      }
    })
  }
  // Holidays arrive as { date: 'dd/MM/yyyy' } — convert to yyyy-MM-dd for <input type="date">.
  const holidays = (raw.holidays || []).map((h) => {
    const s = typeof h === 'string' ? h : h.date || ''
    const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
    return m ? `${m[3]}-${m[2]}-${m[1]}` : s
  })
  // Breaks arrive as { dayOfWeek, start, end } — keep the weekday with each break.
  const breaks = (raw.breaks || []).map((b) => ({
    dayOfWeek: b.dayOfWeek ?? 0,
    start: b.start || b.startTime || '13:00',
    end: b.end || b.endTime || '14:00',
  }))
  return {
    workingDays: base.workingDays,
    maxPerDay: raw.maxPerDay ?? raw.maxAppointmentsPerDay ?? base.maxPerDay,
    maxPerMonth: raw.maxPerMonth ?? raw.maxAppointmentsPerMonth ?? base.maxPerMonth,
    holidays,
    breaks,
  }
}

// Payload shape the API expects (see HANDOVER.md):
// { days: [{ dayOfWeek, isWorkingDay, startTime, endTime, maxPerDay }],
//   holidays: [{ date, reason }], breaks: [{ dayOfWeek, startTime, endTime }],
//   maxAppointmentsPerMonth }.
function schedulePayload(schedule) {
  const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  return {
    days: dayKeys.map((key, i) => ({
      dayOfWeek: i,
      isWorkingDay: !!schedule.workingDays[key]?.enabled,
      startTime: schedule.workingDays[key]?.start || null,
      endTime: schedule.workingDays[key]?.end || null,
      maxPerDay: schedule.maxPerDay === '' || schedule.maxPerDay === undefined ? null : Number(schedule.maxPerDay),
    })),
    holidays: (schedule.holidays || []).map((h) => ({ date: typeof h === 'string' ? h : h.date, reason: typeof h === 'string' ? null : h.reason || null })),
    breaks: (schedule.breaks || []).map((b) => ({
      dayOfWeek: b.dayOfWeek ?? 0,
      startTime: b.start || b.startTime,
      endTime: b.end || b.endTime,
    })),
    maxAppointmentsPerMonth: schedule.maxPerMonth === '' || schedule.maxPerMonth === undefined ? null : Number(schedule.maxPerMonth),
  }
}

/**
 * Doctor admin — route #/admin.
 * Demo login only: any email + password is accepted in demo mode. This must
 * be replaced by the main GOclinic system's auth before real use — no real
 * auth system is invented here.
 *
 * Sidebar: Services, Schedule, Pending Payments, Appointments, Finance,
 * Clinic Settings. All data comes from the API (src/api.js).
 */
export default function AdminPage({ t, lang }) {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem('goclinic-admin-demo') === '1')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [tab, setTab] = useState('services')
  const [doctors, setDoctors] = useState([])
  const [doctorId, setDoctorId] = useState('')
  const [clinicId, setClinicId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)

  // Services
  const [services, setServices] = useState([])
  const [serviceForm, setServiceForm] = useState(EMPTY_SERVICE)
  const [serviceError, setServiceError] = useState('')
  // Schedule
  const [schedule, setSchedule] = useState(DEFAULT_SCHEDULE())
  const [newHoliday, setNewHoliday] = useState('')
  const [newBreak, setNewBreak] = useState({ dayOfWeek: 0, start: '13:00', end: '14:00' })
  // Settings
  const [settings, setSettings] = useState({ cliqAlias: '', cliqAccountId: '', revenueAccount: '4', currency: 'JOD' })
  // No-show grace period (per doctor, 15–360 min, default 30)
  const [gracePeriod, setGracePeriod] = useState('30')
  const [graceError, setGraceError] = useState('')
  // Payments
  const [payments, setPayments] = useState([])
  const [rejectId, setRejectId] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  // Appointments
  const [apptDate, setApptDate] = useState(todayIsoDate())
  const [appointments, setAppointments] = useState([])
  // Finance
  const [finFrom, setFinFrom] = useState(todayIsoDate().slice(0, 8) + '01')
  const [finTo, setFinTo] = useState(todayIsoDate())
  const [finance, setFinance] = useState(null)

  const showError = (err) => {
    setError(err instanceof ApiError && err.status === 0 ? t.apiUnreachable : err?.message || String(err))
  }
  const clearMessages = () => { setError(''); setNotice('') }

  const handleLogin = (e) => {
    e.preventDefault()
    // Demo only — any credentials accepted. Replace with main-system auth.
    if (!loginEmail.trim() || !loginPassword) return
    sessionStorage.setItem('goclinic-admin-demo', '1')
    setAuthed(true)
  }
  const handleLogout = () => {
    sessionStorage.removeItem('goclinic-admin-demo')
    setAuthed(false)
  }

  // Load doctors once signed in; default to the first (seed: Dr. Motasem).
  useEffect(() => {
    if (!authed) return
    api.getDoctors().then((list) => {
      const arr = Array.isArray(list) ? list : list?.doctors || []
      setDoctors(arr)
      if (arr.length) {
        setDoctorId(String(arr[0].id))
        setClinicId(arr[0].clinicId ? String(arr[0].clinicId) : arr[0].clinicSlug || 'motasem-clinic')
      }
    }).catch(showError)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed])

  const loadServices = useCallback(async () => {
    if (!doctorId) return
    setLoading(true)
    try { setServices(await api.getAdminServices(doctorId)) } catch (err) { showError(err) } finally { setLoading(false) }
  }, [doctorId])

  const loadSchedule = useCallback(async () => {
    if (!doctorId) return
    try { setSchedule(normalizeSchedule(await api.getSchedule(doctorId))) } catch (err) { showError(err) }
  }, [doctorId])

  const loadSettings = useCallback(async () => {
    if (!clinicId) return
    try {
      const s = await api.getClinicSettings(clinicId)
      setSettings({
        cliqAlias: s.cliqAlias || s.alias || '',
        cliqAccountId: s.cliqAccountCode || s.cliqAccountId || s.cliqAccount || '',
        revenueAccount: s.revenueAccountFid ?? s.revenueAccount ?? s.revenueAccountId ?? '4',
        currency: s.currency || 'JOD',
      })
    } catch (err) { showError(err) }
  }, [clinicId])

  const loadPayments = useCallback(async () => {
    try {
      const list = await api.getPendingPayments()
      setPayments(Array.isArray(list) ? list : list?.payments || [])
    } catch (err) { showError(err) }
  }, [])

  const loadDoctorSettings = useCallback(async () => {
    if (!doctorId) return
    try {
      const s = await api.getDoctorSettings(doctorId)
      const g = s.gracePeriodMinutes ?? s.gracePeriod ?? 30
      setGracePeriod(String(g))
    } catch (err) { showError(err) }
  }, [doctorId])

  const loadAppointments = useCallback(async () => {
    try {
      const list = await api.getAppointments(doctorId || undefined, apptDate)
      setAppointments(Array.isArray(list) ? list : list?.appointments || [])
    } catch (err) { showError(err) }
  }, [doctorId, apptDate])

  const loadFinance = useCallback(async () => {
    try {
      const res = await api.getFinance(finFrom, finTo)
      // API shape: { totalRevenue, vouchers: [{ voucherNo, voucherDate, reference,
      //   remarks, totalAmount, patient, lines: [{ accountName, debit, credit }] }] }.
      const entries = (res?.vouchers || []).map((v) => ({
        id: v.id,
        date: v.voucherDate,
        patientName: v.patient,
        serviceName: v.remarks,
        amount: v.totalAmount,
        debitAccount: v.lines?.find((l) => Number(l.debit) > 0)?.accountName,
        creditAccount: v.lines?.find((l) => Number(l.credit) > 0)?.accountName,
        voucherNo: v.voucherNo,
        reference: v.reference,
      }))
      setFinance({ totalRevenue: res?.totalRevenue ?? 0, entries })
    } catch (err) { showError(err) }
  }, [finFrom, finTo])

  // Load the active tab's data whenever the tab / doctor / clinic changes.
  useEffect(() => {
    if (!authed) return
    clearMessages()
    if (tab === 'services') loadServices()
    if (tab === 'schedule') loadSchedule()
    if (tab === 'settings') { loadSettings(); loadDoctorSettings() }
    if (tab === 'payments') loadPayments()
    if (tab === 'appointments') loadAppointments()
    if (tab === 'finance') loadFinance()
  }, [authed, tab, doctorId, clinicId, loadServices, loadSchedule, loadSettings, loadDoctorSettings, loadPayments, loadAppointments, loadFinance])

  // -- Services ------------------------------------------------------------
  const saveService = async (e) => {
    e.preventDefault()
    setServiceError('')
    const duration = Number(serviceForm.durationMinutes)
    if (!serviceForm.name.trim()) { setServiceError(t.nameRequiredShort); return }
    if (serviceForm.price === '' || Number(serviceForm.price) < 0 || Number.isNaN(Number(serviceForm.price))) {
      setServiceError(t.priceInvalid); return
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 300) { setServiceError(t.durationMax); return }
    const payload = {
      doctorId: Number(doctorId) || doctorId,
      name: serviceForm.name.trim(),
      serviceType: serviceForm.type.trim(),
      price: Number(serviceForm.price),
      durationMinutes: duration,
    }
    try {
      if (serviceForm.id) await api.updateService(serviceForm.id, payload)
      else await api.createService(payload)
      setServiceForm(EMPTY_SERVICE)
      setNotice(t.saved)
      loadServices()
    } catch (err) { setServiceError(err.message) }
  }

  const removeService = async (id) => {
    if (!window.confirm(t.delete + '?')) return
    try { await api.deleteService(id); setNotice(t.deleted); loadServices() } catch (err) { showError(err) }
  }

  // -- Schedule ------------------------------------------------------------
  const saveSchedule = async () => {
    try {
      await api.updateSchedule(doctorId, schedulePayload(schedule))
      setNotice(t.saved)
    } catch (err) { showError(err) }
  }

  // -- Settings ------------------------------------------------------------
  const saveSettings = async (e) => {
    e.preventDefault()
    if (!settings.cliqAlias.trim()) { setError(t.aliasRequired); return }
    try {
      await api.updateClinicSettings(clinicId, {
        cliqAlias: settings.cliqAlias.trim(),
        cliqAccountCode: settings.cliqAccountId.trim(),
        revenueAccountFid: Number(settings.revenueAccount) || 4,
        currency: settings.currency,
      })
      setNotice(t.saved)
    } catch (err) { showError(err) }
  }

  // -- No-show grace period (per doctor, 15–360 min) -----------------------
  const saveGracePeriod = async (e) => {
    e.preventDefault()
    setGraceError('')
    const minutes = Number(gracePeriod)
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 360) {
      setGraceError(t.gracePeriodInvalid)
      return
    }
    try {
      await api.updateGracePeriod(doctorId, minutes)
      setNotice(t.saved)
    } catch (err) { showError(err) }
  }

  // -- Appointments: mark No-Show ------------------------------------------
  const markNoShow = async (bookingId) => {
    if (!window.confirm(t.markNoShowQuestion)) return
    try {
      await api.markNoShow(bookingId)
      setNotice(t.noShowMarked)
      loadAppointments()
    } catch (err) { showError(err) }
  }

  // -- Payments ------------------------------------------------------------
  const confirmPayment = async (id) => {
    if (!window.confirm(t.confirmPaymentQuestion)) return
    try {
      const res = await api.confirmPayment(id)
      const voucher = res?.voucherNo || res?.voucherReference || res?.voucher || ''
      setNotice(t.paymentConfirmed + (voucher || '—'))
      loadPayments()
    } catch (err) { showError(err) }
  }
  const rejectPayment = async (id) => {
    try {
      await api.rejectPayment(id, rejectReason.trim())
      setRejectId(null); setRejectReason('')
      setNotice(t.paymentRejected)
      loadPayments()
    } catch (err) { showError(err) }
  }

  if (!authed) {
    return (
      <div className="page">
        <div className="card login-card">
          <div className="card-head">{t.adminLogin}</div>
          <div className="card-body">
            <div className="small-note">{t.adminLoginDemo}</div>
            <form onSubmit={handleLogin}>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="admin-email">{t.email}</label>
                  <input id="admin-email" type="email" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} />
                </div>
              </div>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="admin-pass">{t.password}</label>
                  <input id="admin-pass" type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} />
                </div>
              </div>
              <div className="btn-row">
                <button type="submit" className="btn btn-navy" disabled={!loginEmail.trim() || !loginPassword}>{t.signIn}</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    )
  }

  const tabs = [
    ['services', t.services],
    ['schedule', t.schedule],
    ['payments', t.pendingPayments],
    ['appointments', t.appointments],
    ['finance', t.finance],
    ['settings', t.clinicSettings],
  ]
  const financeEntries = finance?.entries || finance?.revenue || (Array.isArray(finance) ? finance : [])
  const financeTotal = finance?.total ?? finance?.totalRevenue ??
    financeEntries.reduce((sum, e) => sum + (Number(e.amount) || 0), 0)

  return (
    <div className="page-wide">
      <div className="small-note small-screen-note">{t.smallScreenNote}</div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {notice && <div className="success-box">{notice}</div>}

      <div className="card">
        <div className="card-head">
          <span>{t.doctorAdmin}</span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              aria-label={t.doctor}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #d9dee6' }}
            >
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name || d.fullName}</option>)}
            </select>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>{t.signOut}</button>
          </span>
        </div>
      </div>

      <div className="admin-layout">
        <aside className="sidebar">
          <div className="side-label">{t.doctorAdmin}</div>
          {tabs.map(([key, label]) => (
            <button key={key} type="button" className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
              {label}
              {key === 'payments' && payments.length > 0 ? ` (${payments.length})` : ''}
            </button>
          ))}
        </aside>

        <div className="admin-main">
          {loading && <p>{t.loading}</p>}

          {/* ---- Services ---- */}
          {tab === 'services' && (
            <div>
              <h2>{t.services}</h2>
              <p className="hint" style={{ color: '#64748b' }}>
                {t.appointmentLength}: {t.durationMax}
              </p>
              <form onSubmit={saveService}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="svc-name">{t.serviceName} *</label>
                    <input id="svc-name" value={serviceForm.name} onChange={(e) => setServiceForm({ ...serviceForm, name: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="svc-type">{t.serviceType}</label>
                    <input id="svc-type" value={serviceForm.type} onChange={(e) => setServiceForm({ ...serviceForm, type: e.target.value })} placeholder="e.g. Consultation" />
                  </div>
                  <div className="field">
                    <label htmlFor="svc-price">{t.price} *</label>
                    <input id="svc-price" type="number" min="0" step="0.01" value={serviceForm.price} onChange={(e) => setServiceForm({ ...serviceForm, price: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="svc-duration">{t.duration} ({t.minutes}, 1–300) *</label>
                    <input id="svc-duration" type="number" min="1" max="300" value={serviceForm.durationMinutes} onChange={(e) => setServiceForm({ ...serviceForm, durationMinutes: e.target.value })} />
                  </div>
                </div>
                {serviceError && <div className="error-box">{serviceError}</div>}
                <div className="btn-row">
                  <button type="submit" className="btn btn-red">{serviceForm.id ? t.save : t.addService}</button>
                  {serviceForm.id && (
                    <button type="button" className="btn btn-ghost" onClick={() => setServiceForm(EMPTY_SERVICE)}>{t.cancel}</button>
                  )}
                </div>
              </form>

              <div className="table-wrap" style={{ marginTop: 16 }}>
                <table className="grid">
                  <thead>
                    <tr><th>{t.service}</th><th>{t.serviceType}</th><th>{t.price}</th><th>{t.duration}</th><th>{t.actions}</th></tr>
                  </thead>
                  <tbody>
                    {services.map((s) => (
                      <tr key={s.id}>
                        <td>{s.name}</td>
                        <td>{s.type || '—'}</td>
                        <td>{formatMoney(s.price, s.currency)}</td>
                        <td>{s.durationMinutes || s.duration} {t.minutes}</td>
                        <td>
                          <button type="button" className="btn btn-blue btn-sm" onClick={() => setServiceForm({
                            id: s.id, name: s.name, type: s.type || '', price: s.price, durationMinutes: s.durationMinutes || s.duration,
                          })}>{t.edit}</button>{' '}
                          <button type="button" className="btn btn-red btn-sm" onClick={() => removeService(s.id)}>{t.delete}</button>
                        </td>
                      </tr>
                    ))}
                    {services.length === 0 && <tr><td colSpan="5">—</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ---- Schedule ---- */}
          {tab === 'schedule' && (
            <div>
              <h2>{t.schedule}</h2>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="max-day">{t.maxPerDay}</label>
                  <input id="max-day" type="number" min="0" value={schedule.maxPerDay} onChange={(e) => setSchedule({ ...schedule, maxPerDay: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="max-month">{t.maxPerMonth}</label>
                  <input id="max-month" type="number" min="0" value={schedule.maxPerMonth} onChange={(e) => setSchedule({ ...schedule, maxPerMonth: e.target.value })} />
                </div>
              </div>
              <h3>{t.workingDays}</h3>
              {DAYS.map((day) => {
                const row = schedule.workingDays[day.key]
                const label = lang === 'ar' ? day.ar : day.en
                return (
                  <div key={day.key} className="form-row" style={{ alignItems: 'center' }}>
                    <label className="checkbox-row" style={{ flex: '0 0 130px' }}>
                      <input
                        type="checkbox" checked={!!row.enabled}
                        onChange={(e) => setSchedule({ ...schedule, workingDays: { ...schedule.workingDays, [day.key]: { ...row, enabled: e.target.checked } } })}
                      /> {label}
                    </label>
                    <input type="time" value={row.start} disabled={!row.enabled} aria-label={`${label} ${t.startTime}`}
                      onChange={(e) => setSchedule({ ...schedule, workingDays: { ...schedule.workingDays, [day.key]: { ...row, start: e.target.value } } })} />
                    <span>–</span>
                    <input type="time" value={row.end} disabled={!row.enabled} aria-label={`${label} ${t.endTime}`}
                      onChange={(e) => setSchedule({ ...schedule, workingDays: { ...schedule.workingDays, [day.key]: { ...row, end: e.target.value } } })} />
                  </div>
                )
              })}
              <h3 style={{ marginTop: 16 }}>{t.holidays}</h3>
              <div className="form-row">
                <div className="field">
                  <input type="date" value={newHoliday} onChange={(e) => setNewHoliday(e.target.value)} aria-label={t.holidays} />
                </div>
                <button type="button" className="btn btn-orange" disabled={!newHoliday}
                  onClick={() => { if (!schedule.holidays.includes(newHoliday)) setSchedule({ ...schedule, holidays: [...schedule.holidays, newHoliday] }); setNewHoliday('') }}>
                  {t.addHoliday}
                </button>
              </div>
              <ul>
                {(schedule.holidays || []).map((h) => (
                  <li key={h}>{formatDate(h)} <button type="button" className="btn btn-red btn-sm" onClick={() => setSchedule({ ...schedule, holidays: schedule.holidays.filter((x) => x !== h) })}>{t.delete}</button></li>
                ))}
              </ul>
              <h3 style={{ marginTop: 16 }}>{t.breaks}</h3>
              <div className="form-row">
                <select value={newBreak.dayOfWeek} onChange={(e) => setNewBreak({ ...newBreak, dayOfWeek: Number(e.target.value) })} aria-label={t.workingDays}>
                  {DAYS.map((d, i) => (<option key={d.key} value={i}>{lang === 'ar' ? d.ar : d.en}</option>))}
                </select>
                <input type="time" value={newBreak.start} onChange={(e) => setNewBreak({ ...newBreak, start: e.target.value })} aria-label={t.startTime} />
                <span>–</span>
                <input type="time" value={newBreak.end} onChange={(e) => setNewBreak({ ...newBreak, end: e.target.value })} aria-label={t.endTime} />
                <button type="button" className="btn btn-orange"
                  onClick={() => setSchedule({ ...schedule, breaks: [...schedule.breaks, { ...newBreak }] })}>
                  {t.addBreak}
                </button>
              </div>
              {(schedule.breaks || []).length === 0 && <p>{t.noBreaks}</p>}
              <ul>
                {(schedule.breaks || []).map((b, i) => (
                  <li key={i}>{DAYS[b.dayOfWeek] ? (lang === 'ar' ? DAYS[b.dayOfWeek].ar : DAYS[b.dayOfWeek].en) : ''} {b.start} – {b.end} <button type="button" className="btn btn-red btn-sm" onClick={() => setSchedule({ ...schedule, breaks: schedule.breaks.filter((_, j) => j !== i) })}>{t.delete}</button></li>
                ))}
              </ul>
              <div className="btn-row">
                <button type="button" className="btn btn-red" onClick={saveSchedule}>{t.save}</button>
              </div>
            </div>
          )}

          {/* ---- Pending payments ---- */}
          {tab === 'payments' && (
            <div>
              <h2>{t.pendingPayments}</h2>
              {payments.length === 0 ? <p>{t.noPendingPayments}</p> : (
                <div className="table-wrap">
                  <table className="grid">
                    <thead>
                      <tr>
                        <th>{t.patient}</th><th>{t.doctorCol}</th><th>{t.serviceCol}</th><th>{t.amount}</th>
                        <th>{t.reference}</th><th>{t.screenshot}</th><th>{t.submitted}</th><th>{t.hold}</th><th>{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => {
                        const id = p.id || p.paymentId || p.bookingId
                        const shot = p.screenshotUrl || p.screenshot || ''
                        return (
                          <tr key={id}>
                            <td>{p.patientName || p.patient?.name}<br /><small>{p.phone || p.patient?.phone || ''}</small></td>
                            <td>{p.doctorName || p.doctor?.name || '—'}</td>
                            <td>{p.serviceName || p.service?.name || '—'}</td>
                            <td>{formatMoney(p.amount, p.currency)}</td>
                            <td>{p.reference || p.transactionReference || '—'}</td>
                            <td>
                              {shot ? (
                                <a href={shot} target="_blank" rel="noreferrer">
                                  <img className="thumb-sm" src={shot} alt="Payment screenshot" />
                                </a>
                              ) : '—'}
                            </td>
                            <td>{formatDateTime(p.submittedAt || p.createdAt)}</td>
                            <td>{p.holdExpiresAt ? formatDateTime(p.holdExpiresAt) : '—'}</td>
                            <td>
                              <button type="button" className="btn btn-green btn-sm" onClick={() => confirmPayment(id)}>{t.confirm}</button>{' '}
                              <button type="button" className="btn btn-red btn-sm" onClick={() => setRejectId(id)}>{t.reject}</button>
                              {rejectId === id && (
                                <div style={{ marginTop: 8, minWidth: 220 }}>
                                  <input
                                    value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
                                    placeholder={t.rejectReasonPlaceholder} style={{ width: '100%', padding: 6, marginBottom: 6 }}
                                  />
                                  <button type="button" className="btn btn-red btn-sm" onClick={() => rejectPayment(id)} disabled={!rejectReason.trim()}>{t.reject}</button>{' '}
                                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRejectId(null); setRejectReason('') }}>{t.cancel}</button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="btn-row">
                <button type="button" className="btn btn-blue" onClick={loadPayments}>{t.refreshStatus}</button>
              </div>
            </div>
          )}

          {/* ---- Appointments ---- */}
          {tab === 'appointments' && (
            <div>
              <h2>{t.appointments}</h2>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="appt-date">{t.date} (DD/MM/YYYY)</label>
                  <input id="appt-date" type="date" value={apptDate} onChange={(e) => setApptDate(e.target.value)} />
                  {apptDate && <span className="hint">{formatDate(apptDate)}</span>}
                </div>
                <div className="field" style={{ alignSelf: 'flex-end' }}>
                  <button type="button" className="btn btn-blue" onClick={loadAppointments}>{t.filter}</button>
                </div>
              </div>
              {appointments.length === 0 ? <p>{t.noAppointments}</p> : (
                <div className="table-wrap">
                  <table className="grid">
                    <thead>
                      <tr><th>{t.patient}</th><th>{t.nationalId}</th><th>{t.serviceCol}</th><th>{t.start}</th><th>{t.end}</th><th>{t.status}</th><th>{t.paymentStatus}</th><th>{t.actions}</th></tr>
                    </thead>
                    <tbody>
                      {appointments.map((a) => (
                        <tr key={a.id || a.bookingId}>
                          <td>{a.patientName || a.patient?.name}<br /><small>{a.phone || ''}</small></td>
                          <td>{a.nationalId || '—'}</td>
                          <td>{a.serviceName || a.service?.name || '—'}</td>
                          <td>{formatDateTime(a.startUtc || a.start)}</td>
                          <td>{formatDateTime(a.endUtc || a.end)}</td>
                          <td><span className={`badge badge-${a.status}`}>{a.status === 'NoShow' ? t.noShow : a.status}</span></td>
                          <td>{a.paymentStatus || '—'}{a.originalPaymentId ? <><br /><small>{t.rebookedFrom}</small></> : ''}</td>
                          <td>
                            {a.status === 'Confirmed' && (
                              <button type="button" className="btn btn-orange btn-sm" onClick={() => markNoShow(a.bookingId || a.id)}>{t.markNoShow}</button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ---- Finance ---- */}
          {tab === 'finance' && (
            <div>
              <h2>{t.finance}</h2>
              <div className="form-row">
                <div className="field">
                  <label htmlFor="fin-from">{t.start}</label>
                  <input id="fin-from" type="date" value={finFrom} onChange={(e) => setFinFrom(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="fin-to">{t.end}</label>
                  <input id="fin-to" type="date" value={finTo} onChange={(e) => setFinTo(e.target.value)} />
                </div>
                <div className="field" style={{ alignSelf: 'flex-end' }}>
                  <button type="button" className="btn btn-blue" onClick={loadFinance}>{t.filter}</button>
                </div>
              </div>
              <p><strong>{t.totalRevenue}:</strong> <span className="price-tag">{formatMoney(financeTotal, settings.currency)}</span></p>
              {financeEntries.length === 0 ? <p>{t.noFinanceEntries}</p> : (
                <div className="table-wrap">
                  <table className="grid">
                    <thead>
                      <tr>
                        <th>{t.date}</th><th>{t.patient}</th><th>{t.serviceCol}</th><th>{t.amount}</th>
                        <th>{t.debit}</th><th>{t.credit}</th><th>{t.voucher}</th><th>{t.reference}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financeEntries.map((e, i) => (
                        <tr key={e.id || e.voucherNo || i}>
                          <td>{formatDate(e.date || e.createdAt)}</td>
                          <td>{e.patientName || e.patient?.name || '—'}</td>
                          <td>{e.serviceName || e.service?.name || '—'}</td>
                          <td>{formatMoney(e.amount, e.currency)}</td>
                          <td>{e.debitAccount || e.debit || 'CliQ'}</td>
                          <td>{e.creditAccount || e.credit || 'Revenue FID 4'}</td>
                          <td>{e.voucherNo || e.voucherReference || '—'}</td>
                          <td>{e.reference || e.cliqReference || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ---- Clinic settings ---- */}
          {tab === 'settings' && (
            <div>
              <h2>{t.clinicSettings}</h2>
              <h3>{t.gracePeriod}</h3>
              <form onSubmit={saveGracePeriod}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="set-grace">{t.gracePeriod} ({t.minutes}, 15–360) *</label>
                    <input
                      id="set-grace" type="number" min="15" max="360" value={gracePeriod}
                      onChange={(e) => setGracePeriod(e.target.value)}
                    />
                    <span className="hint">{t.gracePeriodHint}</span>
                  </div>
                </div>
                {graceError && <div className="error-box">{graceError}</div>}
                <div className="btn-row">
                  <button type="submit" className="btn btn-red">{t.save}</button>
                </div>
              </form>
              <form onSubmit={saveSettings}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="set-alias">{t.cliqAlias} *</label>
                    <input id="set-alias" value={settings.cliqAlias} onChange={(e) => setSettings({ ...settings, cliqAlias: e.target.value })} />
                    <span className="hint">Shown to patients on the CliQ payment page.</span>
                  </div>
                  <div className="field">
                    <label htmlFor="set-cliq-acct">{t.cliqAccount}</label>
                    <input id="set-cliq-acct" value={settings.cliqAccountId} onChange={(e) => setSettings({ ...settings, cliqAccountId: e.target.value })} placeholder="e.g. 110102" />
                  </div>
                </div>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="set-rev">{t.revenueAccount}</label>
                    <input id="set-rev" value={settings.revenueAccount} onChange={(e) => setSettings({ ...settings, revenueAccount: e.target.value })} />
                    <span className="hint">Default: FID 4 (Revenue).</span>
                  </div>
                  <div className="field">
                    <label htmlFor="set-currency">{t.currency}</label>
                    <select id="set-currency" value={settings.currency} onChange={(e) => setSettings({ ...settings, currency: e.target.value })}>
                      <option value="JOD">JOD</option>
                      <option value="USD">USD</option>
                      <option value="SAR">SAR</option>
                      <option value="AED">AED</option>
                    </select>
                  </div>
                </div>
                <div className="btn-row">
                  <button type="submit" className="btn btn-red">{t.save}</button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
