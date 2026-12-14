import { useEffect, useMemo, useState } from 'react'
import { ApiError, api, formatDate, formatDateTime, formatMoney, todayIsoDate, toStartUtc } from '../api.js'

const NATIONAL_ID_RE = /^[0-9]{9,20}$/ // Jordanian personal ID: digits only, 9–20 chars

/**
 * No-show rebook page — route #/rebook.
 * A patient whose confirmed, paid appointment became No-Show rebooks ONCE
 * with the same payment: no new payment, no refund. Identity is the CliQ
 * transaction reference + the national ID entered at booking.
 *
 * Availability works EXACTLY like the first booking (BookingPage): picking a
 * date loads the day's slots from /api/availability, busy slots are shown
 * unavailable, and a taken slot shows the same warning with the 3 nearest
 * available slots to pick from. The server-side 409 + nearest slots in
 * RebookAsync is only a backstop — the patient never submits for a slot
 * the page already knows is taken.
 */
export default function RebookPage({ t, clinicSlug }) {
  const [doctors, setDoctors] = useState([])
  const [services, setServices] = useState([])
  const [doctorId, setDoctorId] = useState('')
  const [serviceId, setServiceId] = useState('')
  const [date, setDate] = useState(todayIsoDate())
  const [slots, setSlots] = useState([])
  const [nearest, setNearest] = useState([])
  const [slot, setSlot] = useState('')
  const [slotIsNearest, setSlotIsNearest] = useState(false)
  const [reference, setReference] = useState('')
  const [nationalId, setNationalId] = useState('')
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [loadingDoctors, setLoadingDoctors] = useState(true)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(null)

  const doctor = useMemo(() => doctors.find((d) => String(d.id) === String(doctorId)), [doctors, doctorId])
  const service = useMemo(() => services.find((s) => String(s.id) === String(serviceId)), [services, serviceId])

  const showError = (err) => {
    if (err instanceof ApiError && err.status === 0) setError(t.apiUnreachable)
    else if (err instanceof ApiError) setError(err.message)
    else setError(String(err?.message || err))
  }

  // Load doctors for the clinic.
  useEffect(() => {
    let cancelled = false
    setLoadingDoctors(true)
    api
      .getDoctors(undefined, clinicSlug)
      .then((list) => {
        if (cancelled) return
        const arr = Array.isArray(list) ? list : list?.doctors || []
        setDoctors(arr)
        if (arr.length === 1) setDoctorId(String(arr[0].id))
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
      const list = res?.slots || res?.availableSlots || (Array.isArray(res) ? res : [])
      const near = res?.nearestAvailable || res?.nearest || []
      setSlots(list.map((s) => (typeof s === 'string' ? { time: s, available: true } : s)))
      setNearest(near.map((s) => (typeof s === 'string' ? { time: s, available: true } : s)))
    } catch (err) {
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

  // A nearest slot may be on a different day — switch the date with it,
  // otherwise the rebook would be created on the wrong day.
  const pickSlot = (time, isNearest, slotDate) => {
    setSlot(time)
    setSlotIsNearest(isNearest)
    if (slotDate) setDate(slotDate)
    setError('')
  }

  const handleRebook = async (e) => {
    e.preventDefault()
    setError('')
    const errs = {}
    if (!reference.trim()) errs.reference = t.transactionReference + ' — ' + t.referenceHint
    if (!nationalId.trim()) errs.nationalId = t.nationalIdRequired
    else if (!NATIONAL_ID_RE.test(nationalId.trim())) errs.nationalId = t.nationalIdInvalid
    if (!doctorId) errs.doctor = t.chooseDoctorFirst
    if (!serviceId) errs.service = t.chooseServiceFirst
    if (!date) errs.date = t.chooseDateFirst
    if (!slot) errs.slot = t.chooseSlotFirst
    setErrors(errs)
    if (Object.keys(errs).length > 0) return

    setSubmitting(true)
    try {
      const res = await api.rebook({
        reference: reference.trim(),
        nationalId: nationalId.trim(),
        doctorId: Number(doctorId) || doctorId,
        serviceId: Number(serviceId) || serviceId,
        startUtc: toStartUtc(date, slot),
      })
      setDone(res)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const near = err.body?.nearestAvailable || err.body?.nearest || []
        if (near.length > 0) {
          setNearest(near.map((s) => (typeof s === 'string' ? { time: s } : s)))
          setSlot('')
          setSlotIsNearest(false)
        }
        setError(t.slotTaken)
        loadAvailability(doctorId, serviceId, date)
      } else {
        showError(err)
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (done) {
    return (
      <div className="page">
        <div className="card">
          <div className="card-head">{t.rebookTitle}</div>
          <div className="card-body">
            <div className="success-box">{t.rebookSuccess}</div>
            <dl className="kv">
              <dt>{t.patient}</dt><dd>{done.patientName || '—'}</dd>
              <dt>{t.doctor}</dt><dd>{doctor?.name || doctor?.fullName || done.doctorName || '—'}</dd>
              <dt>{t.service}</dt><dd>{done.serviceName || service?.name || '—'}</dd>
              <dt>{t.date}</dt><dd>{formatDate(done.startUtc || done.start)}</dd>
              <dt>{t.time}</dt><dd>{formatDateTime(done.startUtc || done.start)}</dd>
              <dt>{t.appointmentLength}</dt><dd>{done.durationMinutes || service?.durationMinutes || service?.duration} {t.minutes}</dd>
              <dt>{t.reference}</dt><dd>{reference}</dd>
            </dl>
            <div className="info-note">{t.rebookAlreadyPaid}</div>
            <div className="btn-row">
              <a className="btn btn-navy" href="#/book">{t.bookAppointment}</a>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="page">
      <div className="small-note small-screen-note">{t.smallScreenNote}</div>
      {error && <div className="error-box" role="alert">{error}</div>}

      <div className="card">
        <div className="card-head">{t.rebookTitle}</div>
        <div className="card-body">
          <p>{t.rebookIntro}</p>

          <form onSubmit={handleRebook}>
            {/* Identity: same payment info as at payment time */}
            <div className="form-row">
              <div className="field">
                <label htmlFor="rebook-reference">{t.transactionReference} *</label>
                <input
                  id="rebook-reference" value={reference} onChange={(e) => setReference(e.target.value)}
                  placeholder="e.g. 123456789" className={errors.reference ? 'input-error' : ''}
                />
                <span className="hint">{t.referenceHint}</span>
                {errors.reference && <span className="field-error">{errors.reference}</span>}
              </div>
              <div className="field">
                <label htmlFor="rebook-national-id">{t.nationalId} *</label>
                <input
                  id="rebook-national-id" inputMode="numeric" value={nationalId}
                  onChange={(e) => setNationalId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 1000000000" className={errors.nationalId ? 'input-error' : ''}
                />
                <span className="hint">{t.nationalIdHint}</span>
                {errors.nationalId && <span className="field-error">{errors.nationalId}</span>}
              </div>
            </div>

            {/* Doctor & service */}
            <div className="form-row">
              <div className="field">
                <label htmlFor="rebook-doctor">{t.doctor} *</label>
                {loadingDoctors ? (
                  <p>{t.loading}</p>
                ) : (
                  <select id="rebook-doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                    <option value="">{t.selectDoctor}</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name || d.fullName}
                        {d.specialty ? ` — ${d.specialty}` : ''}
                      </option>
                    ))}
                  </select>
                )}
                {errors.doctor && <span className="field-error">{errors.doctor}</span>}
              </div>
              <div className="field">
                <label htmlFor="rebook-service">{t.service} *</label>
                <select
                  id="rebook-service" value={serviceId} disabled={!doctorId}
                  onChange={(e) => setServiceId(e.target.value)}
                >
                  <option value="">{t.selectService}</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {formatMoney(s.price, s.currency)} — {s.durationMinutes || s.duration} {t.minutes}
                    </option>
                  ))}
                </select>
                {errors.service && <span className="field-error">{errors.service}</span>}
              </div>
            </div>

            {service && (
              <dl className="kv">
                <dt>{t.service}</dt><dd>{service.name}</dd>
                <dt>{t.price}</dt><dd><span className="price-tag">{formatMoney(service.price, service.currency)}</span></dd>
                <dt>{t.appointmentLength}</dt><dd>{service.durationMinutes || service.duration} {t.minutes}</dd>
              </dl>
            )}

            {/* Date & time — same availability UI as the first booking */}
            {doctorId && serviceId && (
              <div>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="rebook-date">{t.date} (DD/MM/YYYY) *</label>
                    <input
                      id="rebook-date" type="date" value={date} min={todayIsoDate()}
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
                {errors.slot && <span className="field-error">{errors.slot}</span>}
              </div>
            )}

            <div className="btn-row">
              <a className="btn btn-ghost" href="#/book">{t.back}</a>
              <button type="submit" className="btn btn-green" disabled={submitting || !slot}>
                {submitting ? t.loading : t.rebookSubmit}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
