import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import { createPortal } from 'react-dom'

export function IconButton({ title, children, className = '', ...props }) {
  return (
    <button type="button" aria-label={title} title={title} className={'icon ' + className} {...props}>
      {children}
    </button>
  )
}
export function Logo() {
  return (
    <svg viewBox="0 0 38 34" width="35" height="33" aria-hidden="true">
      <path
        d="M3 21L8 13M9 27L20 7M18 27L29 7M30 21L35 13"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="4.8"
      />
    </svg>
  )
}
function menuItems(el) {
  return [...el.querySelectorAll('button:enabled')].filter(button => button.getClientRects().length)
}
export function Popover({ anchor, children, onClose, align = 'left', up = false, point, className = '', focusMenu = false }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    if (focusMenu) menuItems(ref.current)[0]?.focus({ preventScroll: true })
  }, [focusMenu])
  useLayoutEffect(() => {
    const el = ref.current
    const place = () => {
      const box = point
        ? { left: point.x, right: point.x, top: point.y, bottom: point.y }
        : anchor?.getBoundingClientRect()
      if (!box) return
      const { width, height } = el.getBoundingClientRect()
      let x = align === 'left' ? box.left : box.right - width
      let y = up ? box.top - height - 6 : box.bottom + 6
      if (y + height > window.innerHeight - 8) y = box.top - height - 6
      if (y < 8) y = box.bottom + 6
      el.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + 'px'
      el.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px'
    }
    place()
    const outside = (e) => {
      if (!el.contains(e.target) && !anchor?.contains(e.target)) onClose()
    }
    const navigate = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        anchor?.focus()
        return
      }
      if (e.target !== anchor && !el.contains(e.target)) return
      if (e.key === 'Tab') {
        onClose()
        anchor?.focus()
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      const items = menuItems(el)
      if (!items.length) return
      e.preventDefault()
      e.stopPropagation()
      const index = items.indexOf(e.target)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
        e.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length : index) - 1
      items[next].focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', navigate, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', navigate, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, point, up, align, onClose])
  return createPortal(
    <div
      className={'popover ' + className}
      ref={ref}
      onClick={(event) => {
        if (event.target.closest('button:not([data-stay])')) onClose()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
export function MenuButton({ children, menu, align, up, menuClassName, ...props }) {
  const [anchor, set] = useState(null)
  const keyboard = useRef(false)
  return (
    <>
      <button
        {...props}
        type="button"
        aria-haspopup="true"
        aria-expanded={!!anchor}
        onKeyDown={e => {
          if (e.key !== 'ArrowDown' || anchor) return
          e.preventDefault()
          e.stopPropagation()
          keyboard.current = true
          set(e.currentTarget)
        }}
        onClick={e => {
          keyboard.current = e.detail === 0
          set(anchor ? null : e.currentTarget)
        }}
      >
        {children}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => set(null)} align={align} up={up} className={menuClassName} focusMenu={keyboard.current}>
          {menu}
        </Popover>
      )}
    </>
  )
}
export function Select({ value, options, onChange, title, className = '', ...props }) {
  return (
    <MenuButton
      {...props}
      className={'select ' + className}
      title={title}
      aria-label={title}
      align="right"
      menu={options.map((opt) => {
        const [id, label] = Array.isArray(opt) ? opt : [opt, opt]
        return (
          <button key={id} className={id === value ? 'chosen' : ''} onClick={() => onChange(id)}>
            {label}
            {value === id && <Check size={14} />}
          </button>
        )
      })}
    >
      {options.map((o) => (Array.isArray(o) ? o : [o, o])).find(([id]) => id === value)?.[1] || value}
      <ChevronDown size={14} />
    </MenuButton>
  )
}
export function Modal({ title, children, onClose, width = 430 }) {
  const ref = useRef(null)
  useEffect(() => {
    const d = ref.current
    d.showModal()
    d.querySelector('input[data-initial]')?.select()
    return () => d.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      style={{ width }}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog-content">
        <header>
          <h2>{title}</h2>
          <IconButton title="Close" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
export function Range({ title, value, onChange, min = 0, max = 1, step = 0.01, ...props }) {
  return (
    <input
      {...props}
      className="range"
      aria-label={title}
      title={title}
      type="range"
      value={value}
      step={step}
      min={min}
      max={max}
      style={{ '--fill': ((value - min) / (max - min)) * 100 + '%' }}
      onChange={(e) => onChange(+e.target.value)}
    />
  )
}
