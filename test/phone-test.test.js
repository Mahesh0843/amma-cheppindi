import { describe, expect, it } from 'vitest'
import { soloVerdict, verdict } from '../phone-test/run.mjs'

const done = ['PART low', 'HEAR 1 voice | x', 'PART high', 'FINISHED']
const deaf = ['PART low', 'HEAR 1 silence | x', 'HEAR 2 refused | x', 'FINISHED']

describe('phone test result', () => {
  it('says yes when low beeps and the caller were both heard', () => {
    expect(verdict({ low: '2 3', voice: 'yes', high: '1 2 3' }, done)).toMatch(/^YES.*way 2, 3/)
    expect(verdict({ low: '1', voice: 'no', high: 'none' }, done)).toMatch(/^YES/)
  })
  it('says half when only one direction works', () => {
    expect(verdict({ low: '1', voice: 'no', high: '1' }, deaf)).toMatch(/^HALF. It can speak/)
    expect(verdict({ low: 'none', voice: 'no', high: 'none' }, done)).toMatch(/^HALF. It can hear/)
  })
  it('does not trust beeps heard only with the microphone on', () => {
    expect(verdict({ low: 'none', voice: 'no', high: '1 2' }, done)).toMatch(/^NOT CLEAR/)
  })
  it('says no when nothing worked', () => {
    expect(verdict({ low: 'none', voice: 'no', high: '' }, deaf)).toMatch(/^NO\./)
  })
  it('never says no when the test was cut off', () => {
    expect(verdict({ low: 'none', voice: 'no', high: 'none' }, ['PART low'])).toMatch(/^NOT KNOWN/)
    expect(verdict({ low: '1', voice: 'no', high: 'none' }, ['PART low'])).toMatch(/^HALF SO FAR/)
  })
})

describe('phone test result without a second phone', () => {
  it('says very likely, never a plain yes', () => {
    expect(soloVerdict(['HEAR 1 voice | x', 'SENT 1 unseen | x', 'SENT 2 seen | x', 'FINISHED'])).toMatch(/^VERY LIKELY YES.*Way 2/)
  })
  it('does not call unseen beeps a failure', () => {
    expect(soloVerdict(['HEAR 2 voice | x', 'SENT 1 unseen | x', 'FINISHED'])).toMatch(/^HALF. It can hear.*second phone/)
  })
  it('tells apart no voice, nothing at all and a cut call', () => {
    expect(soloVerdict(['HEAR 1 silence | x', 'SENT 1 seen | x', 'FINISHED'])).toMatch(/^HALF. Its beeps/)
    expect(soloVerdict(['HEAR 1 silence | x', 'SENT 1 refused | x', 'FINISHED'])).toMatch(/^NOT THIS WAY/)
    expect(soloVerdict(['HEAR 1 voice | x', 'STOP ended'])).toMatch(/^NOT KNOWN YET/)
  })
})
