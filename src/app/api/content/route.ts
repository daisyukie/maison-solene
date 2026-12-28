import { NextResponse } from 'next/server'
import { isAdmin } from '@/lib/adminSession'
import { getSiteContent, saveSiteContent } from '@/lib/contentStore'

export async function GET() {
  const content = await getSiteContent()
  return NextResponse.json(content)
}

export async function POST(request: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })
  }

  try {
    const updatedContent = await request.json()
    await saveSiteContent(updatedContent)
    return NextResponse.json({ success: true, content: updatedContent })
  } catch (err) {
    console.error('Error saving content:', err)
    return NextResponse.json({ error: 'Falha ao salvar conteúdo' }, { status: 500 })
  }
}
