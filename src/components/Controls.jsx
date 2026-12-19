import { useEffect, useRef } from 'react'
import { MAX, useBag } from '../lib/bag'
import { flyToBag } from '../lib/fly'
import { fullName, priceQuestion, rupees } from '../lib/order'
import { MinusIcon, PlusIcon } from './Icons'

export function Stepper({ sku, label }) {
  const { qtyOf, setQty } = useBag()
  const qty = qtyOf(sku)
  return (
    <div className="stepper" role="group" aria-label={`Quantity of ${label}`}>
      <button type="button" onClick={() => setQty(sku, qty - 1)} aria-label={qty === 1 ? `Remove ${label}` : `One less ${label}`}>
        <MinusIcon />
      </button>
      <output aria-live="polite">{qty}</output>
      <button type="button" data-more disabled={qty >= MAX} onClick={() => setQty(sku, qty + 1)} aria-label={`One more ${label}`}>
        <PlusIcon />
      </button>
    </div>
  )
}

// "Add to bag" turns into a quantity stepper, and back. Keyboard focus moves with it.
export function AddControl({ product, variant }) {
  const { qtyOf, add } = useBag()
  const ref = useRef(null)
  const acted = useRef(false)
  const inBag = qtyOf(variant.sku) > 0
  const label = `${fullName(product)} ${variant.weight}`

  useEffect(() => {
    if (!acted.current) return
    acted.current = false
    ref.current.querySelector(inBag ? '[data-more]' : 'button').focus({ preventScroll: true })
  }, [inBag])

  return (
    <div className="add" ref={ref} onClickCapture={() => { acted.current = true }}>
      {inBag ? (
        <Stepper sku={variant.sku} label={label} />
      ) : (
        <button type="button" className="btn btn-add" onClick={(e) => { flyToBag(e.currentTarget); add(variant.sku) }} aria-label={`Add to bag: ${label}`}>
          Add to bag
        </button>
      )}
    </div>
  )
}

export function Price({ product, variant }) {
  if (variant.price !== null) return rupees(variant.price)
  return (
    <a className="ask" href={priceQuestion(product, variant)} target="_blank" rel="noreferrer">
      Ask the price
    </a>
  )
}
