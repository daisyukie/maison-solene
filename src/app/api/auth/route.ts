import { NextResponse } from 'next/server'
import { isAdmin, newSessionCookie, passwordMatches } from '@/lib/adminSession'

export async function GET() {
  return NextResponse.json({ authenticated: await isAdmin() })
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { action, password } = body

    if (action === 'logout') {
      const response = NextResponse.json({ success: true })
      response.cookies.delete('admin_session')
      return response
    }

    if (passwordMatches(password)) {
      const response = NextResponse.json({ success: true })
      response.cookies.set(newSessionCookie())
      return response
    }

    return NextResponse.json({ success: false, error: 'Senha incorreta' }, { status: 401 })
  } catch {
    return NextResponse.json({ success: false, error: 'Requisição inválida' }, { status: 400 })
  }
}
