import { AVATARS } from '../data/constants'

const SVG_NS = 'http://www.w3.org/2000/svg'

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v))
  }
  return node
}

export function createAvatarSvg(
  avatarId: number,
  mood: 'normal' | 'sick' | 'dead' | 'worried' | 'happy' = 'normal'
): SVGSVGElement {
  const cfg = AVATARS[Math.abs(avatarId) % AVATARS.length]!
  const svg = el('svg', { viewBox: '0 0 64 64', class: 'avatar-svg', 'aria-hidden': 'true' })

  // Backdrop circle
  const bg = mood === 'dead' ? '#334155' : mood === 'sick' ? '#581c87' : '#e0f2fe'
  svg.appendChild(el('circle', { cx: 32, cy: 32, r: 30, fill: bg, stroke: '#1e293b', 'stroke-width': 2.5 }))

  // Shoulders / Outfit
  svg.appendChild(
    el('path', {
      d: 'M12 58 C14 44, 50 44, 52 58 Z',
      fill: mood === 'dead' ? '#64748b' : cfg.outfit,
      stroke: '#1e293b',
      'stroke-width': 2,
    })
  )

  // Hair back for ponytail/bun
  if (cfg.hairStyle === 'ponytail') {
    svg.appendChild(el('circle', { cx: 47, cy: 27, r: 7, fill: cfg.hair, stroke: '#1e293b', 'stroke-width': 1.5 }))
  } else if (cfg.hairStyle === 'bun') {
    svg.appendChild(el('circle', { cx: 32, cy: 11, r: 7, fill: cfg.hair, stroke: '#1e293b', 'stroke-width': 1.5 }))
  }

  // Head
  const skinColor = mood === 'dead' ? '#cbd5e1' : mood === 'sick' ? '#d8b4fe' : cfg.skin
  svg.appendChild(el('circle', { cx: 32, cy: 29, r: 15, fill: skinColor, stroke: '#1e293b', 'stroke-width': 2 }))

  // Hair front
  if (cfg.hairStyle === 'spiky') {
    svg.appendChild(
      el('path', {
        d: 'M17 26 L20 13 L27 18 L32 10 L38 18 L44 13 L47 26 C42 20, 22 20, 17 26 Z',
        fill: cfg.hair,
        stroke: '#1e293b',
        'stroke-width': 1.5,
      })
    )
  } else if (cfg.hairStyle === 'bob') {
    svg.appendChild(
      el('path', {
        d: 'M16 32 C16 14, 48 14, 48 32 L45 25 C38 21, 26 21, 19 25 Z',
        fill: cfg.hair,
        stroke: '#1e293b',
        'stroke-width': 1.5,
      })
    )
  } else if (cfg.hairStyle === 'curly') {
    svg.appendChild(
      el('path', {
        d: 'M16 26 C15 17, 22 12, 32 13 C42 12, 49 17, 48 26 C44 22, 39 21, 32 22 C25 21, 20 22, 16 26 Z',
        fill: cfg.hair,
        stroke: '#1e293b',
        'stroke-width': 1.5,
      })
    )
  } else if (cfg.hairStyle !== 'bald') {
    svg.appendChild(
      el('path', {
        d: 'M18 25 C20 14, 44 14, 46 25 C40 21, 24 21, 18 25 Z',
        fill: cfg.hair,
        stroke: '#1e293b',
        'stroke-width': 1.5,
      })
    )
  }

  // Accessories
  if (cfg.accessory === 'bandana') {
    svg.appendChild(el('rect', { x: 17, y: 19, width: 30, height: 5, rx: 2, fill: '#ef4444', stroke: '#1e293b', 'stroke-width': 1.5 }))
  } else if (cfg.accessory === 'strawhat') {
    svg.appendChild(el('ellipse', { cx: 32, cy: 17, rx: 22, ry: 4.5, fill: '#facc15', stroke: '#1e293b', 'stroke-width': 1.5 }))
    svg.appendChild(el('path', { d: 'M21 16 C22 8, 42 8, 43 16 Z', fill: '#eab308', stroke: '#1e293b', 'stroke-width': 1.5 }))
  } else if (cfg.accessory === 'flower') {
    svg.appendChild(el('circle', { cx: 45, cy: 19, r: 4, fill: '#f472b6', stroke: '#1e293b', 'stroke-width': 1.2 }))
    svg.appendChild(el('circle', { cx: 45, cy: 19, r: 1.5, fill: '#fef08a' }))
  }

  // Eyes & Mouth based on mood
  if (mood === 'dead') {
    svg.appendChild(el('path', { d: 'M23 26 L28 31 M28 26 L23 31', stroke: '#1e293b', 'stroke-width': 2.2, 'stroke-linecap': 'round' }))
    svg.appendChild(el('path', { d: 'M36 26 L41 31 M41 26 L36 31', stroke: '#1e293b', 'stroke-width': 2.2, 'stroke-linecap': 'round' }))
    svg.appendChild(el('path', { d: 'M28 38 L36 38', stroke: '#1e293b', 'stroke-width': 2 }))
  } else if (mood === 'sick') {
    svg.appendChild(el('circle', { cx: 26, cy: 29, r: 3.2, fill: 'none', stroke: '#581c87', 'stroke-width': 1.8 }))
    svg.appendChild(el('circle', { cx: 38, cy: 29, r: 3.2, fill: 'none', stroke: '#581c87', 'stroke-width': 1.8 }))
    svg.appendChild(el('path', { d: 'M26 38 Q29 35 32 38 T38 38', fill: 'none', stroke: '#1e293b', 'stroke-width': 2 }))
  } else {
    svg.appendChild(el('circle', { cx: 26, cy: 29, r: 2.3, fill: '#1e293b' }))
    svg.appendChild(el('circle', { cx: 38, cy: 29, r: 2.3, fill: '#1e293b' }))
    if (cfg.accessory === 'glasses') {
      svg.appendChild(el('circle', { cx: 26, cy: 29, r: 5, fill: 'none', stroke: '#0f172a', 'stroke-width': 1.6 }))
      svg.appendChild(el('circle', { cx: 38, cy: 29, r: 5, fill: 'none', stroke: '#0f172a', 'stroke-width': 1.6 }))
      svg.appendChild(el('line', { x1: 31, y1: 29, x2: 33, y2: 29, stroke: '#0f172a', 'stroke-width': 1.6 }))
    } else if (cfg.accessory === 'eyepatch') {
      svg.appendChild(el('circle', { cx: 38, cy: 29, r: 4.5, fill: '#0f172a' }))
      svg.appendChild(el('line', { x1: 21, y1: 23, x2: 45, y2: 31, stroke: '#0f172a', 'stroke-width': 1.5 }))
    }
    if (mood === 'worried') {
      svg.appendChild(el('ellipse', { cx: 32, cy: 38, rx: 3.5, ry: 2.8, fill: '#7f1d1d' }))
      svg.appendChild(el('path', { d: 'M44 24 Q47 28 44 31 Q41 28 44 24', fill: '#38bdf8' }))
    } else if (mood === 'happy') {
      svg.appendChild(el('path', { d: 'M26 36 Q32 42 38 36', fill: 'none', stroke: '#1e293b', 'stroke-width': 2.2, 'stroke-linecap': 'round' }))
    } else {
      svg.appendChild(el('path', { d: 'M27 37 Q32 40 37 37', fill: 'none', stroke: '#1e293b', 'stroke-width': 2, 'stroke-linecap': 'round' }))
    }
  }

  return svg
}
