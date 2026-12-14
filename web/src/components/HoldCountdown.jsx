import { useEffect, useState } from 'react'
import { formatCountdown, secondsUntil } from '../api.js'

/** Live MM:SS countdown to an ISO expiry time. Calls onExpire once at 0. */
export default function HoldCountdown({ expiresAt, onExpire }) {
  const [remaining, setRemaining] = useState(() => secondsUntil(expiresAt))

  useEffect(() => {
    setRemaining(secondsUntil(expiresAt))
    const timer = setInterval(() => {
      const left = secondsUntil(expiresAt)
      setRemaining(left)
      if (left <= 0) {
        clearInterval(timer)
        if (onExpire) onExpire()
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [expiresAt, onExpire])

  return (
    <span className={`countdown${remaining <= 300 ? ' low' : ''}`}>
      {remaining > 0 ? formatCountdown(remaining) : '00:00'}
    </span>
  )
}
