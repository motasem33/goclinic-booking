import { useEffect, useState } from 'react'
import { ApiError, api, formatDate, formatDateTime, formatMoney } from '../api.js'
import HoldCountdown from '../components/HoldCountdown.jsx'

const MAX_FILE_BYTES = 5 * 1024 * 1024 // 5 MB

/**
 * CliQ payment page — route #/payment/:bookingId.
 * Shows the clinic CliQ alias + exact amount, takes the transaction
 * reference, the amount paid and a screenshot, then POSTs multipart
 * form-data to /api/bookings/{id}/payment.
 * NO card payment exists here — manual CliQ only (Gate to Pay cancelled).
 */
export default function PaymentPage({ t, bookingId }) {
  const [booking, setBooking] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState('')
  const [nationalId, setNationalId] = useState('')
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [holdExpired, setHoldExpired] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api
      .getBooking(bookingId)
      .then((b) => { if (!cancelled) setBooking(b) })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof ApiError && err.status === 0 ? t.apiUnreachable : err.message)
      })
      .finally(() => !cancelled && setLoading(false))
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId])

  // Pre-fill the amount with the exact service price once the booking loads.
  useEffect(() => {
    if (booking?.amount !== undefined && booking?.amount !== null) setAmount(String(booking.amount))
    else if (booking?.service?.price !== undefined) setAmount(String(booking.service.price))
  }, [booking])

  const onFileChange = (e) => {
    const f = e.target.files?.[0]
    setFieldError('')
    if (!f) { setFile(null); setPreview(''); return }
    if (!f.type.startsWith('image/')) {
      setFieldError(t.screenshotHint)
      e.target.value = ''
      return
    }
    if (f.size > MAX_FILE_BYTES) {
      setFieldError('Screenshot must be 5 MB or smaller.')
      e.target.value = ''
      return
    }
    setFile(f)
    setPreview(URL.createObjectURL(f))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setFieldError('')
    setError('')
    if (!reference.trim()) { setFieldError(t.transactionReference + ' — ' + t.referenceHint); return }
    if (!amount || Number(amount) <= 0) { setFieldError(t.amountPaid + ' — ' + t.priceInvalid); return }
    // National ID must match the ID entered at booking (verified by the API).
    if (!nationalId.trim()) { setFieldError(t.nationalId + ' — ' + t.nationalIdRequired); return }
    if (!/^[0-9]{9,20}$/.test(nationalId.trim())) { setFieldError(t.nationalId + ' — ' + t.nationalIdInvalid); return }
    if (!file) { setFieldError(t.screenshotHint); return }

    const form = new FormData()
    form.append('reference', reference.trim())
    form.append('amount', String(amount))
    form.append('nationalId', nationalId.trim())
    form.append('screenshot', file)

    setSubmitting(true)
    try {
      await api.submitPayment(bookingId, form)
      window.location.hash = `#/pending/${bookingId}`
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(t.slotTaken)
      } else if (err instanceof ApiError && err.status === 0) {
        setError(t.apiUnreachable)
      } else {
        setError(err.message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <div className="page"><p>{t.loading}</p></div>
  if (error && !booking) return <div className="page"><div className="error-box">{error}</div></div>
  if (!booking) return <div className="page"><p>{t.loading}</p></div>

  const alias = booking.cliqAlias || booking.clinicCliqAlias || booking.doctor?.cliqAlias || '—'
  const price = booking.amount ?? booking.service?.price
  const currency = booking.currency || booking.service?.currency || 'JOD'
  const holdExpiresAt = booking.holdExpiresAt || booking.holdExpires

  return (
    <div className="page">
      <div className="small-note small-screen-note">{t.smallScreenNote}</div>
      {error && <div className="error-box" role="alert">{error}</div>}

      <div className="card">
        <div className="card-head">
          {t.paymentTitle}
          <span>{t.holdRemaining}: <HoldCountdown expiresAt={holdExpiresAt} onExpire={() => setHoldExpired(true)} /></span>
        </div>
        <div className="card-body">
          {holdExpired && (
            <div className="error-box">
              {t.holdExpired} — {t.nextRejected}
              <div className="btn-row"><a className="btn btn-navy" href="#/book">{t.bookAppointment}</a></div>
            </div>
          )}

          <dl className="kv">
            <dt>{t.patient}</dt><dd>{booking.patientName || booking.patient?.name}</dd>
            <dt>{t.doctor}</dt><dd>{booking.doctorName || booking.doctor?.name}</dd>
            <dt>{t.service}</dt><dd>{booking.serviceName || booking.service?.name}</dd>
            <dt>{t.date}</dt><dd>{formatDate(booking.startUtc || booking.start)}</dd>
            <dt>{t.time}</dt><dd>{formatDateTime(booking.startUtc || booking.start)}</dd>
          </dl>

          <h3 style={{ marginTop: 16 }}>{t.payAmount}</h3>
          <p><span className="price-tag">{formatMoney(price, currency)}</span></p>

          <h3>{t.cliqAlias}</h3>
          <div className="alias-box">
            <div className="alias">{alias}</div>
            <div style={{ color: '#64748b', fontSize: 13 }}>{t.payToAliasHint}</div>
          </div>

          <h3>{t.checksTitle}</h3>
          <ul className="check-list">
            <li>{t.checkAmount}</li>
            <li>{t.checkAlias}</li>
            <li>{t.checkRecent}</li>
            <li>{t.checkReference}</li>
          </ul>

          <div className="small-note" style={{ marginTop: 16 }}>
            <strong>{t.honestLimitTitle}.</strong> {t.honestLimit}
          </div>

          <form onSubmit={handleSubmit}>
            <div className="form-row">
              <div className="field">
                <label htmlFor="reference">{t.transactionReference} *</label>
                <input
                  id="reference" value={reference} onChange={(e) => setReference(e.target.value)}
                  placeholder="e.g. 123456789"
                />
                <span className="hint">{t.referenceHint}</span>
              </div>
              <div className="field">
                <label htmlFor="amountPaid">{t.amountPaid} ({currency}) *</label>
                <input
                  id="amountPaid" type="number" min="0" step="0.01" value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <span className="hint">{t.price}: {formatMoney(price, currency)}</span>
              </div>
              <div className="field">
                <label htmlFor="national-id">{t.nationalId} *</label>
                <input
                  id="national-id" inputMode="numeric" value={nationalId}
                  onChange={(e) => setNationalId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 1000000000"
                />
                <span className="hint">{t.nationalIdHint}</span>
              </div>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="screenshot">{t.screenshot} *</label>
                <input id="screenshot" type="file" accept="image/*" onChange={onFileChange} />
                <span className="hint">{t.screenshotHint}</span>
                {preview && <img className="thumb" src={preview} alt="Payment screenshot preview" />}
              </div>
            </div>
            {fieldError && <div className="error-box">{fieldError}</div>}
            <div className="btn-row">
              <button type="submit" className="btn btn-green" disabled={submitting || holdExpired}>
                {submitting ? t.loading : t.submitPayment}
              </button>
              <a className="btn btn-ghost" href={`#/pending/${bookingId}`}>{t.pendingTitle}</a>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
