import { useEffect, useMemo, useState } from 'react'
import { ApiError, api, formatDate, formatMoney, todayIsoDate, toStartUtc } from '../api.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NATIONAL_ID_RE = /^[0-9]{9,20}$/ // Jordanian personal ID: digits only, 9–20 chars
/**
 * Patient booking page — route #/book?clinic=<slug>&doctor=<id>
 * or #/book/:clinicSlug/:doctorId.
 *
 * Steps: 1 doctor+service → 2 date+time → 3 patient details → 4 confirm
 * (POST /api/bookings creates a 30-minute hold) → redirect to #/payment/:id.
 * Step 5 (CliQ payment) lives on the Payment page.
 */
export default function BookingPage({ t, lang, clinicSlug, doctorId: routeDoctorId }) {
  const [doctors, setDoctors] = useState([])
  const [services, setServices] = useState([])
  const [doctorId, setDoctorId] = useState(routeDoctorId || '')
  const [serviceId, setServiceId] = useState('')
  const [date, setDate] = useState(todayIsoDate())
  const [slots, setSlots] = useState([])
  const [nearest, setNearest] = useState([])
  const [slot, setSlot] = useState('')
  const [slotIsNearest, setSlotIsNearest] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [nationalId, setNationalId] = useState('')
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [loadingDoctors, setLoadingDoctors] = useState(true)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [step, setStep] = useState(1)

  const doctor = useMemo(() => doctors.find((d) => String(d.id) === String(doctorId)), [doctors, doctorId])
  const service = useMemo(() => services.find((s) => String(s.id) === String(serviceId)), [services, serviceId])

  const showError = (err) => {
    if (err instanceof ApiError && err.status === 0) setError(t.apiUnreachable)
    else if (err instanceof ApiError) setError(err.message)
    else setError(String(err?.message || err))
  }

  // Load doctors for the clinic (seed: Motasem Clinic / Dr. Motasem).
  useEffect(() => {
    let cancelled = false
    setLoadingDoctors(true)
    api
      .getDoctors(undefined, clinicSlug)
      .then((list) => {
        if (cancelled) return
        const arr = Array.isArray(list) ? list : list?.doctors || []
        setDoctors(arr)
        if (!routeDoctorId && arr.length === 1) setDoctorId(String(arr[0].id))
        if (routeDoctorId && arr.length && !arr.some((d) => String(d.id) === String(routeDoctorId))) {
          // Unknown doctor id in the URL — keep the list, let the patient pick.
          setDoctorId('')
        }
      })
      .catch((err) => !cancelled && showError(err))
      .finally(() => !cancelled && setLoadingDoctors(false))
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Load services when the doctor changes.
  useEffect(() => {
    if (!doctorId) { setServices([]); setServiceId(''); return }
    let cancelled = false
    api
      .getDoctorServices(doctorId)
      .then((list) => {
        if (cancelled) return
        setServices(Array.isArray(list) ? list : list?.services || [])
        setServiceId('')
      })
      .catch((err) => !cancelled && showError(err))
    return () => { cancelled = true }
  }, [doctorId])

  const loadAvailability = async (dId, sId, d) => {
    if (!dId || !sId || !d) return
    setLoadingSlots(true)
    setError('')
    setSlots([])
    setNearest([])
    setSlot('')
    setSlotIsNearest(false)
    try {
      const res = await api.getAvailability(dId, sId, d)
      // API shape: { slots: [...], nearestAvailable: [...] } — tolerate variants.
      const list = res?.slots || res?.availableSlots || (Array.isArray(res) ? res : [])
      const near = res?.nearestAvailable || res?.nearest || []
      setSlots(list.map((s) => (typeof s === 'string' ? { time: s, available: true } : s)))
      setNearest(near.map((s) => (typeof s === 'string' ? { time: s, available: true } : s)))
    } catch (err) {
      // A 409 here means the requested slot/date is taken — the body carries
      // the 3 nearest available slots; show them instead of a dead end.
      if (err instanceof ApiError && err.status === 409) {
        const near = err.body?.nearestAvailable || err.body?.nearest || []
        setNearest(near.map((s) => (typeof s === 'string' ? { time: s } : s)))
        setError(t.slotTaken)
      } else {
        showError(err)
      }
    } finally {
      setLoadingSlots(false)
    }
  }

  useEffect(() => {
    if (doctorId && serviceId && date) loadAvailability(doctorId, serviceId, date)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId, serviceId, date])

  const validatePatient = () => {
    const e = {}
    if (!name.trim()) e.name = t.nameRequired
    if (!phone.trim()) e.phone = t.phoneRequired
    else if (!/^\+?[0-9\s-]{7,}$/.test(phone.trim())) e.phone = t.phoneInvalid
    if (!email.trim()) e.email = t.emailRequired
    else if (!EMAIL_RE.test(email.trim())) e.email = t.emailInvalid
    if (!nationalId.trim()) e.nationalId = t.nationalIdRequired
    else if (!NATIONAL_ID_RE.test(nationalId.trim())) e.nationalId = t.nationalIdInvalid
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleConfirm = async () => {
    setError('')
    if (!doctorId) { setError(t.chooseDoctorFirst); setStep(1); return }
    if (!serviceId) { setError(t.chooseServiceFirst); setStep(1); return }
    if (!date) { setError(t.chooseDateFirst); setStep(2); return }
    if (!slot) { setError(t.chooseSlotFirst); setStep(2); return }
    if (!validatePatient()) { setStep(3); return }

    setSubmitting(true)
    try {
      const booking = await api.createBooking({
        doctorId: Number(doctorId) || doctorId,
        serviceId: Number(serviceId) || serviceId,
        startUtc: toStartUtc(date, slot),
        patientName: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        nationalId: nationalId.trim(),
      })
      const id = booking?.bookingId || booking?.id
      if (!id) throw new Error('The API created a booking but returned no booking id.')
      window.location.hash = `#/payment/${id}`
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const near = err.body?.nearestAvailable || err.body?.nearest || []
        setNearest(near.map((s) => (typeof s === 'string' ? { time: s } : s)))
        setError(t.slotTaken)
        setStep(2)
        // Re-fetch availability so the slot grid is current.
        loadAvailability(doctorId, serviceId, date)
      } else {
        showError(err)
      }
    } finally {
      setSubmitting(false)
    }
  }

  // A nearest slot may be on a different day — switch the date with it,
  // otherwise the booking would be created on the wrong day.
  const pickSlot = (time, isNearest, slotDate) => {
    setSlot(time)
    setSlotIsNearest(isNearest)
    if (slotDate) setDate(slotDate)
    setError('')
  }

  return (
    <div className="page">
      <div className="small-note small-screen-note">{t.smallScreenNote}</div>

      <div className="steps">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className={`step-pill${step === n ? ' active' : ''}${step > n ? ' done' : ''}`}>
            {n === 1 && t.step1Title}
            {n === 2 && t.step2Title}
            {n === 3 && t.step3Title}
            {n === 4 && t.step4Title}
          </div>
        ))}
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}

      {/* Step 1 — doctor & service */}
      <div className="card">
        <div className="card-head">{t.step1Title}</div>
        <div className="card-body">
          {loadingDoctors ? (
            <p>{t.loading}</p>
          ) : (
            <div className="form-row">
              <div className="field">
                <label htmlFor="doctor">{t.doctor}</label>
                <select id="doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                  <option value="">{t.selectDoctor}</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name || d.fullName}
                      {d.specialty ? ` — ${d.specialty}` : ''}
                      {d.clinicName ? ` (${d.clinicName})` : ''}
                    </option>
                  ))}
                </select>
                {clinicSlug && <span className="hint">{t.clinic}: {clinicSlug}</span>}
              </div>
              <div className="field">
                <label htmlFor="service">{t.service}</label>
                <select
                  id="service"
                  value={serviceId}
                  disabled={!doctorId}
                  onChange={(e) => setServiceId(e.target.value)}
                >
                  <option value="">{t.selectService}</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {formatMoney(s.price, s.currency)} — {s.durationMinutes || s.duration} {t.minutes}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {service && (
            <div>
              <dl className="kv">
                <dt>{t.service}</dt><dd>{service.name}</dd>
                <dt>{t.serviceType}</dt><dd>{service.type || '—'}</dd>
                <dt>{t.price}</dt><dd><span className="price-tag">{formatMoney(service.price, service.currency)}</span></dd>
                <dt>{t.appointmentLength}</dt><dd>{service.durationMinutes || service.duration} {t.minutes}</dd>
              </dl>
              <div className="btn-row">
                <button type="button" className="btn btn-navy" onClick={() => setStep(2)} disabled={!serviceId}>
                  {t.step2Title.replace(/^[^—]+—\s*/, '')} →
                </button>
              </div>
            </div>
          )}
          <p style={{ marginTop: 12 }}><a href="#/rebook">{t.rebookLink}</a></p>
        </div>
      </div>

      {/* Step 2 — date & time */}
      {doctorId && serviceId && (
        <div className="card">
          <div className="card-head">{t.step2Title}</div>
          <div className="card-body">
            <div className="form-row">
              <div className="field">
                <label htmlFor="date">{t.date} (DD/MM/YYYY)</label>
                <input
                  id="date"
                  type="date"
                  value={date}
                  min={todayIsoDate()}
                  onChange={(e) => setDate(e.target.value)}
                />
                {date && <span className="hint">{formatDate(date)}</span>}
              </div>
            </div>

            <h3>{t.availableSlots}</h3>
            {loadingSlots ? (
              <p>{t.loading}</p>
            ) : slots.length === 0 && nearest.length === 0 ? (
              <p>{t.noSlots}</p>
            ) : (
              <div className="slot-grid">
                {slots.filter((s) => s.available !== false).map((s) => (
                  <button
                    type="button"
                    key={s.time || s.start}
                    className={`slot${slot === (s.time || s.start) && !slotIsNearest ? ' selected' : ''}`}
                    onClick={() => pickSlot(s.time || s.start, false)}
                  >
                    {s.time || s.start}
                  </button>
                ))}
              </div>
            )}

            {nearest.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3>{t.nearestAvailable}</h3>
                <p className="hint">{t.nearestHint}</p>
                <div className="slot-grid">
                  {nearest.map((s) => (
                    <button
                      type="button"
                      key={s.time || s.start}
                      className={`slot nearest${slot === (s.time || s.start) && slotIsNearest ? ' selected' : ''}`}
                      onClick={() => pickSlot(s.time || s.start, true, s.date)}
                    >
                      {s.time || s.start}
                      {s.date && s.date !== date ? ` — ${formatDate(s.date)}` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {slot && (
              <p style={{ marginTop: 12 }}>
                {t.date}: <strong>{formatDate(date)}</strong> · {t.time}: <strong>{slot}</strong>
              </p>
            )}
            <div className="btn-row">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>{t.back}</button>
              <button type="button" className="btn btn-navy" onClick={() => setStep(3)} disabled={!slot}>
                {t.step3Title.replace(/^[^—]+—\s*/, '')} →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 3 — patient details */}
      {slot && (
        <div className="card">
          <div className="card-head">{t.step3Title}</div>
          <div className="card-body">
            <div className="form-row">
              <div className="field">
                <label htmlFor="pname">{t.yourName} *</label>
                <input
                  id="pname" value={name} onChange={(e) => setName(e.target.value)}
                  className={errors.name ? 'input-error' : ''}
                />
                {errors.name && <span className="field-error">{errors.name}</span>}
              </div>
              <div className="field">
                <label htmlFor="phone">{t.phone} *</label>
                <input
                  id="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                  placeholder="+962 7X XXX XXXX" className={errors.phone ? 'input-error' : ''}
                />
                <span className="hint">{t.phoneHint}</span>
                {errors.phone && <span className="field-error">{errors.phone}</span>}
              </div>
              <div className="field">
                <label htmlFor="email">{t.email} *</label>
                <input
                  id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                  className={errors.email ? 'input-error' : ''}
                />
                {errors.email && <span className="field-error">{errors.email}</span>}
              </div>
              <div className="field">
                <label htmlFor="national-id">{t.nationalId} *</label>
                <input
                  id="national-id" inputMode="numeric" value={nationalId}
                  onChange={(e) => setNationalId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 1000000000" className={errors.nationalId ? 'input-error' : ''}
                />
                <span className="hint">{t.nationalIdHint}</span>
                {errors.nationalId && <span className="field-error">{errors.nationalId}</span>}
              </div>
            </div>
            <div className="btn-row">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(2)}>{t.back}</button>
              <button type="button" className="btn btn-navy" onClick={() => { if (validatePatient()) setStep(4) }}>
                {t.step4Title.replace(/^[^—]+—\s*/, '')} →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 4 — confirm */}
      {step >= 4 && slot && (
        <div className="card">
          <div className="card-head">{t.step4Title}</div>
          <div className="card-body">
            <h3>{t.bookingSummary}</h3>
            <dl className="kv">
              <dt>{t.doctor}</dt><dd>{doctor?.name || doctor?.fullName || doctorId}</dd>
              <dt>{t.service}</dt><dd>{service?.name}</dd>
              <dt>{t.date}</dt><dd>{formatDate(date)}</dd>
              <dt>{t.time}</dt><dd>{slot}</dd>
              <dt>{t.appointmentLength}</dt><dd>{service?.durationMinutes || service?.duration} {t.minutes}</dd>
              <dt>{t.price}</dt><dd><span className="price-tag">{formatMoney(service?.price, service?.currency)}</span></dd>
              <dt>{t.yourName}</dt><dd>{name}</dd>
              <dt>{t.phone}</dt><dd>{phone}</dd>
              <dt>{t.email}</dt><dd>{email}</dd>
              <dt>{t.nationalId}</dt><dd>{nationalId}</dd>
            </dl>
            <div className="info-note">{t.holdInfo}</div>
            <div className="btn-row">
              <button type="button" className="btn btn-ghost" onClick={() => setStep(3)}>{t.back}</button>
              <button type="button" className="btn btn-green" onClick={handleConfirm} disabled={submitting}>
                {submitting ? t.loading : t.confirmBooking}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
