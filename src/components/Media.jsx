import { useEffect, useRef, useState } from 'react'
import { fullName } from '../lib/order'
import { PauseIcon, PlayIcon } from './Icons'

const url = (slug, view, size) => `/media/products/${slug}/jiajan-${slug}-${view}-${size}.webp`

export const viewOf = (product, id) => product.media.views.find((v) => v.id === id) || product.media.views[0]

// No photo yet: satin in the colour of the product. Never a picture of something else.
function NoPhoto({ product }) {
  return <span className="no-photo satin" style={{ '--c': product.color }}><span>No photo yet</span></span>
}

// A studio picture of one product. All of them are 4:5.
export function Shot({ product, view, sizes, alt, eager = false, className }) {
  const picture = viewOf(product, view)
  if (!picture) return <NoPhoto product={product} />
  const src960 = picture.url960 || url(product.slug, picture.id, 960)
  const src480 = picture.url480 || url(product.slug, picture.id, 480)
  return (
    <img
      className={className}
      src={src960}
      srcSet={`${src480} 480w, ${src960} 960w`}
      sizes={sizes}
      width="960"
      height="1200"
      alt={alt ?? `${fullName(product)}, ${picture.label.toLowerCase()}`}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
    />
  )
}

// The product alone, with no background.
export function Cutout({ product, alt = '', large = false, eager = false, className }) {
  if (!product.media.cutout) return null
  const { width, height } = product.media.cutout
  return (
    <img
      className={className}
      src={`/media/products/${product.slug}/jiajan-${product.slug}-cutout${large ? '' : '-small'}.webp`}
      width={width}
      height={height}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      draggable="false"
    />
  )
}

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// A silent product film. It plays only while it is on screen, and never by itself under reduced motion.
export function Film({ product, className }) {
  const ref = useRef(null)
  const wanted = useRef(!still())
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const video = ref.current
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && wanted.current) video.play().catch(() => {})
        else video.pause()
      },
      { threshold: 0.35 },
    )
    observer.observe(video)
    return () => observer.disconnect()
  }, [])

  const toggle = () => {
    const video = ref.current
    wanted.current = video.paused
    if (video.paused) video.play().catch(() => {})
    else video.pause()
  }

  return (
    <div className={`film ${className || ''}`}>
      <video
        ref={ref}
        muted
        loop
        playsInline
        preload="none"
        width="720"
        height="900"
        poster={url(product.slug, product.media.main, 960)}
        src={`/media/products/${product.slug}/jiajan-${product.slug}.mp4`}
        aria-label={`Short film of ${fullName(product)}`}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button type="button" className="film-btn" onClick={toggle} aria-label={playing ? 'Pause the film' : 'Play the film'}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
    </div>
  )
}
