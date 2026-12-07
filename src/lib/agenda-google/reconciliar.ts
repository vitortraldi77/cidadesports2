import 'server-only'
import { prisma } from '../db'
import { STATUS_NA_AGENDA } from '../dominio'
import { sincronizarAgendaFixa, sincronizarReserva } from './sincronizar'

export type ResultadoReconciliacao = { reservas: number; agendas: number; falhas: number }

/**
 * Reconciliação completa banco → Google Agenda.
 *
 * Passa por tudo que deve estar na agenda e por tudo que já esteve (para
 * remover o que saiu), e reafirma o estado de cada um. É idempotente: rodar
 * de novo não duplica nada.
 *
 * Usada pelo `npm run agenda:sincronizar` (primeira publicação e conserto
 * manual) e pelo cron diário da Vercel (/api/cron/sincronizar-agenda), que
 * conserta sozinho o que ficou para trás quando o Google falhou no `after()`
 * de uma mudança de status.
 */
export async function reconciliarAgenda(): Promise<ResultadoReconciliacao> {
  const reservas = await prisma.reserva.findMany({
    where: { OR: [{ status: { in: STATUS_NA_AGENDA } }, { googleEventId: { not: null } }] },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  const agendas = await prisma.agendaFixa.findMany({
    where: { OR: [{ ativa: true }, { googleEventId: { not: null } }] },
    select: { id: true },
    orderBy: { id: 'asc' },
  })

  let falhas = 0
  for (const { id } of reservas) if (!(await sincronizarReserva(id))) falhas++
  for (const { id } of agendas) if (!(await sincronizarAgendaFixa(id))) falhas++

  return { reservas: reservas.length, agendas: agendas.length, falhas }
}
