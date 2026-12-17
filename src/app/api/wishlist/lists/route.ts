import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const MAX_NAME_LENGTH = 60

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('wishlist_lists')
    .select('id, name')
    .eq('user_id', user.id)
    .order('created_at')
  if (error) {
    console.error('[wishlist/lists] load failed:', error.message)
    return NextResponse.json({ error: 'Could not load your lists' }, { status: 500 })
  }
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const { name } = await req.json().catch(() => ({}))
  const trimmed = typeof name === 'string' ? name.trim().slice(0, MAX_NAME_LENGTH) : ''
  if (!trimmed) return NextResponse.json({ error: 'Give the list a name' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('wishlist_lists')
    .insert({ user_id: user.id, name: trimmed })
    .select('id, name')
    .single()
  if (error) {
    console.error('[wishlist/lists] create failed:', error.message)
    return NextResponse.json({ error: 'Could not create the list' }, { status: 500 })
  }
  console.log(`[wishlist/lists] created "${trimmed}" for ${user.id}`)
  return NextResponse.json(data)
}

// Deleting a list deletes the cards in it
export async function DELETE(req: NextRequest) {
  const { id } = await req.json().catch(() => ({}))
  if (typeof id !== 'string') return NextResponse.json({ error: 'Missing list id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('wishlist_lists')
    .delete()
    .eq('user_id', user.id)
    .eq('id', id)
    .select('id')
  if (error) {
    console.error('[wishlist/lists] delete failed:', error.message)
    return NextResponse.json({ error: 'Could not delete the list' }, { status: 500 })
  }
  if (!data?.length) return NextResponse.json({ error: 'List not found' }, { status: 404 })
  console.log(`[wishlist/lists] deleted ${id} for ${user.id}`)
  return NextResponse.json({ ok: true })
}
