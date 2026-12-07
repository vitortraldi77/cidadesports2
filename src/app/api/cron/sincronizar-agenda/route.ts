import { timingSafeEqual } from 'node:crypto'
import { agendaConfigurada } from '@/lib/agenda-google/cliente'
import { reconciliarAgenda } from '@/lib/agenda-google/reconciliar'

/**
 * Reconciliação diária com o Google Agenda, chamada pelo cron da Vercel
 * (vercel.json). Se o Google falhou na hora de uma aprovação, o evento
 * aparece aqui, no máximo um dia depois, sem ninguém precisar lembrar.
 *
 * A Vercel manda `Authorization: Bearer <CRON_SECRET>`. Sem o segredo
 * configurado a rota fica fechada — nunca aberta por esquecimento.
 */

// ~70 agendas fixas e algumas reservas, uma chamada ao Google por vez.
export const maxDuration = 300

function autorizado(request: Request): boolean {
  const segredo = process.env.CRON_SECRET
  if (!segredo) return false
  const recebido = Buffer.from(request.headers.get('authorization') ?? '')
  const esperado = Buffer.from(`Bearer ${segredo}`)
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado)
}

export async function GET(request: Request) {
  if (!autorizado(request)) {
    return Response.json({ erro: 'não autorizado' }, { status: 401 })
  }
  if (!agendaConfigurada()) {
    return Response.json({ erro: 'Google Agenda não configurado' }, { status: 503 })
  }

  const resultado = await reconciliarAgenda()
  console.log('[agenda-google] reconciliação diária:', resultado)
  return Response.json(resultado, { status: resultado.falhas ? 500 : 200 })
}
