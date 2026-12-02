import { describe, expect, it } from 'vitest'
import { applicationCreateSchema } from '../src/nest/modules/applications/applications.service.js'

const base = {
  name: 'Айпери',
  phone: '+996 700 111 222',
  consent: true,
}

describe('схема заявки с лендинга', () => {
  it('принимает заявку на учёбу и нормализует телефон', () => {
    const result = applicationCreateSchema.parse({ ...base, type: 'STUDY', role: 'PARENT' })

    expect(result.phone).toBe('+996700111222')
    expect(result.role).toBe('PARENT')
  })

  it('принимает заявку на работу с опытом и ссылкой', () => {
    const result = applicationCreateSchema.parse({
      ...base,
      type: 'JOB',
      role: 'TEACHER',
      resumeUrl: 'https://example.com/cv',
      experience: 'Пять лет преподавания',
    })

    expect(result.experience).toBe('Пять лет преподавания')
  })

  it('запрещает роль ученика в заявке на работу', () => {
    const result = applicationCreateSchema.safeParse({
      ...base,
      type: 'JOB',
      role: 'STUDENT',
      experience: 'Пять лет преподавания',
    })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path[0] === 'role')).toBe(true)
    }
  })

  it('требует опыт для заявки на работу', () => {
    const result = applicationCreateSchema.safeParse({ ...base, type: 'JOB', role: 'MANAGER' })

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path[0] === 'experience')).toBe(true)
    }
  })

  it('требует согласие на обработку данных', () => {
    const result = applicationCreateSchema.safeParse({ ...base, consent: false, type: 'STUDY', role: 'STUDENT' })

    expect(result.success).toBe(false)
  })

  it('отклоняет ссылку на резюме не по формату http(s)', () => {
    const result = applicationCreateSchema.safeParse({
      ...base,
      type: 'JOB',
      role: 'ADMIN',
      resumeUrl: 'мой-сайт',
      experience: 'Опыт администрирования',
    })

    expect(result.success).toBe(false)
  })
})
