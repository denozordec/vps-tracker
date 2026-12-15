import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { StatusBadge } from './status-badge'

it('distinguishes normal service, missing data and alerts without relying on colour alone', () => {
  const render = (status: string, label: string) => renderToStaticMarkup(<StatusBadge status={status} label={label} />)
  expect(render('up', 'Доступен')).toContain('bg-success')
  expect(render('na', 'Нет данных')).toContain('text-muted-foreground')
  expect(render('na', 'Нет данных')).not.toContain('bg-success')
  expect(render('timeout', 'Таймаут')).toContain('text-warning-foreground')
  const failure = render('server_error', 'Ошибка')
  expect(failure).toContain('Ошибка')
  expect(failure).toContain('text-destructive-foreground')
})
