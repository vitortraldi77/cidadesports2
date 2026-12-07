import 'dotenv/config'
import { createHash, randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Autoriza o sistema a mexer na agenda do Cidade Sports — uma vez só.
 *
 *   npm run agenda:autorizar [-- caminho/do/google-oauth-client.json]
 *
 * 1. Lê o "ID do cliente OAuth" (tipo "App para computador") baixado do
 *    Google Cloud — por padrão, ./google-oauth-client.json.
 * 2. Abre o navegador na tela de consentimento do Google. Entre com
 *    cidadesports@igrejadacidade.org.br e autorize.
 * 3. Recebe a resposta aqui mesmo (http://127.0.0.1, porta aleatória),
 *    troca pelo refresh token e grava no .env:
 *    GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN,
 *    GOOGLE_CALENDAR_ID (se ainda não houver) e CRON_SECRET (idem).
 *
 * Nenhum segredo é impresso na tela. Depois, copie as mesmas variáveis do
 * .env para a Vercel (Settings → Environment Variables) e faça Redeploy.
 *
 * Refazer só é preciso se a autorização for revogada (o sistema avisa com
 * "invalid_grant" no log).
 */

const ESCOPO = 'https://www.googleapis.com/auth/calendar.events'
const AGENDA_PADRAO = 'cidadesports@igrejadacidade.org.br'
const URL_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const URL_TOKEN = 'https://oauth2.googleapis.com/token'
const ARQUIVO_ENV = '.env'

type Cliente = { client_id: string; client_secret: string }

function lerCliente(caminho: string): Cliente {
  if (!existsSync(caminho)) {
    throw new Error(
      `Não achei ${caminho}. Baixe o JSON do "ID do cliente OAuth" no Google Cloud ` +
        '(Credenciais → o cliente → Fazer download do JSON) e salve com esse nome na pasta do projeto.',
    )
  }
  const json = JSON.parse(readFileSync(caminho, 'utf8'))
  const dados = json.installed ?? json.web
  if (!dados?.client_id || !dados?.client_secret) {
    throw new Error(`${caminho} não parece um cliente OAuth (falta client_id/client_secret).`)
  }
  if (!json.installed) {
    console.warn('Aviso: o cliente não é do tipo "App para computador"; o retorno em 127.0.0.1 pode ser recusado.')
  }
  return { client_id: dados.client_id, client_secret: dados.client_secret }
}

/** Troca (ou acrescenta) variáveis no .env, preservando o resto do arquivo. */
function gravarEnv(valores: Record<string, string>, soSeAusente: Record<string, string>) {
  let texto = existsSync(ARQUIVO_ENV) ? readFileSync(ARQUIVO_ENV, 'utf8') : ''
  const fimDeLinha = texto.includes('\r\n') ? '\r\n' : '\n'

  const definir = (nome: string, valor: string, sobrescrever: boolean) => {
    const linha = new RegExp(`^${nome}=.*$`, 'm')
    const atual = texto.match(linha)?.[0]
    const vazio = !atual || /^[A-Z_]+=(""|''|)\s*$/.test(atual)
    if (atual && !sobrescrever && !vazio) return
    const nova = `${nome}="${valor}"`
    if (atual) texto = texto.replace(linha, nova)
    else texto = texto.replace(/\s*$/, '') + fimDeLinha + nova + fimDeLinha
  }

  for (const [nome, valor] of Object.entries(valores)) definir(nome, valor, true)
  for (const [nome, valor] of Object.entries(soSeAusente)) definir(nome, valor, false)
  writeFileSync(ARQUIVO_ENV, texto)
}

function abrirNavegador(url: string) {
  // rundll32 recebe a URL como argumento único — o "&" não é interpretado
  // pelo cmd, como aconteceria com `start`.
  if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url])
  else if (process.platform === 'darwin') execFile('open', [url])
  else execFile('xdg-open', [url])
}

async function main() {
  const cliente = lerCliente(process.argv[2] ?? 'google-oauth-client.json')

  // PKCE: o código que volta pelo navegador só vale junto com este segredo.
  const verificador = randomBytes(32).toString('base64url')
  const desafio = createHash('sha256').update(verificador).digest('base64url')
  const estado = randomBytes(16).toString('hex')

  const codigo = await new Promise<{ codigo: string; redirect: string }>((resolver, rejeitar) => {
    const servidor = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/') {
        res.writeHead(404).end()
        return
      }
      const erro = url.searchParams.get('error')
      const recebido = url.searchParams.get('code')
      const ok = !erro && recebido && url.searchParams.get('state') === estado

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        ok
          ? '<h2>Pronto! O sistema do Cidade Sports foi autorizado.</h2><p>Pode fechar esta aba e voltar ao terminal.</p>'
          : `<h2>A autorização não foi concluída.</h2><p>${erro ?? 'Resposta inválida.'}</p>`,
      )
      servidor.close()
      if (ok) resolver({ codigo: recebido, redirect })
      else rejeitar(new Error(`Autorização recusada ou inválida: ${erro ?? 'state não confere'}`))
    })

    let redirect = ''
    servidor.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
      const url =
        `${URL_AUTH}?` +
        new URLSearchParams({
          client_id: cliente.client_id,
          redirect_uri: redirect,
          response_type: 'code',
          scope: ESCOPO,
          access_type: 'offline',
          prompt: 'consent', // garante que o Google devolva o refresh token
          login_hint: AGENDA_PADRAO,
          state: estado,
          code_challenge: desafio,
          code_challenge_method: 'S256',
        })
      console.log('Abrindo o navegador. Entre com', AGENDA_PADRAO, 'e autorize.')
      console.log('Se não abrir sozinho, copie este endereço no navegador:\n')
      console.log(url, '\n')
      abrirNavegador(url)
    })

    setTimeout(() => {
      servidor.close()
      rejeitar(new Error('Tempo esgotado (5 min) esperando a autorização.'))
    }, 5 * 60_000).unref()
  })

  const resposta = await fetch(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: codigo.codigo,
      redirect_uri: codigo.redirect,
      client_id: cliente.client_id,
      client_secret: cliente.client_secret,
      code_verifier: verificador,
    }),
  })
  if (!resposta.ok) throw new Error(`Falha ao trocar o código: ${await resposta.text()}`)
  const token = (await resposta.json()) as { access_token: string; refresh_token?: string; scope: string }

  if (!token.refresh_token) {
    throw new Error('O Google não devolveu refresh token. Rode de novo (a tela de consentimento precisa aparecer).')
  }
  if (!token.scope.split(' ').includes(ESCOPO)) {
    throw new Error('A permissão de editar eventos da agenda não foi concedida — marque a caixa na tela do Google.')
  }

  // Confere de verdade: a conta autorizada enxerga a agenda padrão?
  const calendarId = process.env.GOOGLE_CALENDAR_ID || AGENDA_PADRAO
  const teste = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?maxResults=1`,
    { headers: { Authorization: `Bearer ${token.access_token}` } },
  )
  if (!teste.ok) {
    throw new Error(
      `Autorizado, mas a agenda ${calendarId} não respondeu (${teste.status}). ` +
        `Você entrou com ${AGENDA_PADRAO}? Detalhe: ${await teste.text()}`,
    )
  }

  gravarEnv(
    {
      GOOGLE_CLIENT_ID: cliente.client_id,
      GOOGLE_CLIENT_SECRET: cliente.client_secret,
      GOOGLE_REFRESH_TOKEN: token.refresh_token,
    },
    {
      GOOGLE_CALENDAR_ID: AGENDA_PADRAO,
      CRON_SECRET: randomBytes(32).toString('base64url'),
    },
  )

  console.log(`\nAutorizado. A agenda ${calendarId} respondeu e o .env foi atualizado com:`)
  console.log('  GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_CALENDAR_ID, CRON_SECRET')
  console.log('Próximo passo: copiar essas 5 variáveis para a Vercel e fazer Redeploy.')
}

main().catch((e) => {
  console.error('\n' + (e instanceof Error ? e.message : String(e)))
  process.exit(1)
})
