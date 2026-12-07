import 'dotenv/config'
import { prisma } from '../src/lib/db'
import { agendaConfigurada } from '../src/lib/agenda-google/cliente'
import { reconciliarAgenda } from '../src/lib/agenda-google/reconciliar'

/**
 * Reconciliação completa banco → Google Agenda.
 *
 *   npm run agenda:sincronizar
 *
 * Para quê:
 * - Publicar, na primeira vez, o que já estava aprovado antes da integração.
 * - Consertar na hora o que ficou para trás quando o Google falhou no
 *   `after()` de uma mudança de status (o cron diário faz o mesmo sozinho).
 *
 * Roda com --conditions=react-server (ver package.json) porque os módulos da
 * agenda importam `server-only`, que fora dessa condição se recusa a carregar.
 */
async function main() {
  if (!agendaConfigurada()) {
    console.error(
      'Google Agenda não configurado: defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ' +
        'GOOGLE_REFRESH_TOKEN e GOOGLE_CALENDAR_ID no .env (ver .env.example).',
    )
    process.exit(1)
  }

  const { reservas, agendas, falhas } = await reconciliarAgenda()

  console.log(
    `Reservas: ${reservas} · Agendas fixas: ${agendas} · ` +
      (falhas ? `${falhas} falha(s) — ver erros acima.` : 'tudo sincronizado.'),
  )

  await prisma.$disconnect()
  process.exit(falhas ? 1 : 0)
}

main()
