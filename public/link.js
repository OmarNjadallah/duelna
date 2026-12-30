// The booking page of one venue: its island alone, without the city around it. The steps under it stay for browsers without scripts.
import '/screen.js'
import { open, place, stepped } from '/island.js'
import { choice } from '/day.js'
const D = JSON.parse(document.getElementById('venues-data').textContent), v = D.venues[0], box = document.querySelector('.atlas'), q = new URLSearchParams(location.search), num = (k) => (/^\d+$/.test(q.get(k) ?? '') ? Number(q.get(k)) : undefined)
document.documentElement.classList.add('isle')
// The island and its button fill the screen under the header, whatever the header needs.
// Then nothing scrolls: a page that slides under the finger gets in the way of the line and the courts. Only a screen too low for all of it still scrolls.
const aside = matchMedia('(min-width: 560px) and (max-width: 1000px) and (max-height: 500px)'), root = document.documentElement, fit = () => { root.classList.remove('still'); const above = Math.round(box.getBoundingClientRect().top + scrollY); box.style.setProperty('--above', `${above}px`); root.classList.toggle('still', innerHeight - above >= (aside.matches ? 200 : 400)) }
// What else there is about the venue opens from its name (day.js).
const about = document.getElementById('about'); if (about && 'popover' in about) { about.popover = 'auto'; about.prepend(Object.assign(document.createElement('h2'), { textContent: about.dataset.name })) }
fit(); addEventListener('resize', fit); place(box)
const kept = sessionStorage.getItem('isle') === v.id; sessionStorage.setItem('isle', v.id)
// Somebody who comes back, or reloads, finds what they had chosen, also when the link asked for something else at first.
const back = ['back_forward', 'reload'].includes(performance.getEntriesByType('navigation')[0]?.type) && !D.change && !!choice(v.id).get()
addEventListener('popstate', () => stepped())
// Somebody who changes a booking starts from what they have.
if (D.change) open(v, { court: D.change.court, still: kept, ask: { ...D.change, also: D.change.also.map(String) } })
else open(v, back ? { still: true } : { court: num('court') ?? v.courts2.find((c) => c.sport === q.get('sport'))?.id, still: kept, ask: { also: q.get('also')?.split(','), date: q.get('date') ?? undefined, start: num('start'), minutes: num('minutes'), /** Nobody chose the time yet, so the light is that of now. */ fresh: q.has('fresh') } })
