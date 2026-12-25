from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Depends
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from app.config import settings
from app.core.errors import AppError
from app.db.session import close_pool
from app.storage.object_store import ensure_bucket
from app.api import auth, documents, chat, notes, study, collections, research, drafts, exports
from app.api import doc_drafts
from app.deps import current_user


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        ensure_bucket()
    except Exception:  # noqa
        pass
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS category text")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS tags jsonb DEFAULT '[]'::jsonb")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS is_favorite boolean DEFAULT false")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS collection_id uuid")
            # Kaynak turu: pdf | youtube (video: bolum zamanlari media icinde)
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_type text DEFAULT 'pdf'")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_url text")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS media jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS glossary jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS glossary_at timestamptz")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS timeline jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS timeline_at timestamptz")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS concept_map jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS concept_map_at timestamptz")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS draft text")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS draft_at timestamptz")
            # Taslak surumu: her yazimda +1 (okuyucudan eklenen bloklar acik taslak sayfasinda ezilmesin)
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS draft_rev int NOT NULL DEFAULT 0")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS lecture text")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS lecture_at timestamptz")
            # Sohbet soru onerileri (kaynak kumesi degismedikce onbellekten)
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS suggestions jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS topics jsonb")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS suggestions_hash text")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS suggestions_at timestamptz")
            # Defter kapagi: renk anahtari + simge adi (bossa istemci/sunucu varsayilani kullanir)
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS cover_color text")
            await conn.execute("ALTER TABLE collections ADD COLUMN IF NOT EXISTS cover_icon text")
            # Belge bazli cikarim onbellegi: sozluk/iliski/olay sonucu belgeye yazilir,
            # "Yenile" yalniz yeni belgeler icin LLM'e gider.
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS doc_extracts ("
                " document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,"
                " kind text NOT NULL,"
                " input_hash text NOT NULL,"
                " payload jsonb,"
                " created_at timestamptz NOT NULL DEFAULT now(),"
                " PRIMARY KEY (document_id, kind))"
            )
            # Isleme ilerlemesi (gomulen parca / toplam parca) ve kaldigi yerden devam icin tekillik
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS progress_done int DEFAULT 0")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS progress_total int DEFAULT 0")
            try:
                await conn.execute(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_chunks_doc_idx ON document_chunks (document_id, chunk_index)")
            except Exception:  # noqa - eski kalinti tekrarlar varsa indeks olmaz, islem yine calisir
                pass
            # Uretilen seslendirmeler: ayni metin bir daha kota harcamasin.
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS tts_cache ("
                " key text PRIMARY KEY,"
                " wav bytea NOT NULL,"
                " chars int NOT NULL DEFAULT 0,"
                " used_at timestamptz NOT NULL DEFAULT now(),"
                " created_at timestamptz NOT NULL DEFAULT now())"
            )
            await conn.execute("CREATE INDEX IF NOT EXISTS tts_cache_used_idx ON tts_cache (used_at)")
            # Ses onbellegi butcesi (S1/M6): bayt sayisi + sabitlenmis (ses ornegi) kayitlar
            await conn.execute("ALTER TABLE tts_cache ADD COLUMN IF NOT EXISTS bytes int NOT NULL DEFAULT 0")
            await conn.execute("ALTER TABLE tts_cache ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false")
            await conn.execute("UPDATE tts_cache SET bytes=octet_length(wav) WHERE bytes=0")
            # Sayfa anlatimi onbellegi (S1/H5): ayni belge+sayfa+metin -> 0 kullanim
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS explain_cache ("
                " document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,"
                " page int NOT NULL DEFAULT 0,"
                " input_hash text NOT NULL,"
                " explanation text NOT NULL,"
                " hits int NOT NULL DEFAULT 0,"
                " created_at timestamptz NOT NULL DEFAULT now(),"
                " used_at timestamptz NOT NULL DEFAULT now(),"
                " PRIMARY KEY (document_id, page))"
            )
            # --- kota tasarrufu ---
            # soru gommeleri (ayni soru bir daha gomulmez)
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS embed_cache (h text PRIMARY KEY, vec vector,"
                " used_at timestamptz NOT NULL DEFAULT now())")
            # defter cevaplari (ayni/cok benzer soru -> kayitli cevap)
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS answer_cache ("
                " id bigserial PRIMARY KEY,"
                " collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,"
                " docs_hash text NOT NULL, qnorm text NOT NULL, question text, qvec vector,"
                " payload jsonb, hits int NOT NULL DEFAULT 0,"
                " created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz NOT NULL DEFAULT now(),"
                " UNIQUE (collection_id, docs_hash, qnorm))")
            # ayni metin iki kez gomulmesin (yeniden yukleme / yeniden isleme)
            try:
                await conn.execute(
                    "CREATE INDEX IF NOT EXISTS chunks_md5_idx ON document_chunks (md5(content))")
            except Exception:  # noqa
                pass
            # defter sohbet gecmisi (sayfa yenilense de kaybolmaz)
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS collection_chats ("
                " id uuid PRIMARY KEY,"
                " collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,"
                " user_id uuid NOT NULL, title text,"
                " created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())")
            await conn.execute("CREATE INDEX IF NOT EXISTS collection_chats_col_idx ON collection_chats (collection_id, updated_at DESC)")
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS collection_messages ("
                " id bigserial PRIMARY KEY,"
                " chat_id uuid NOT NULL REFERENCES collection_chats(id) ON DELETE CASCADE,"
                " question text NOT NULL, payload jsonb,"
                " created_at timestamptz NOT NULL DEFAULT now())")
            await conn.execute("CREATE INDEX IF NOT EXISTS collection_messages_chat_idx ON collection_messages (chat_id, id)")
            # okuyucu (tek belge) sohbeti cevap onbellegi
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS doc_answer_cache ("
                " id bigserial PRIMARY KEY,"
                " document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,"
                " mode text NOT NULL DEFAULT 'default', qnorm text NOT NULL, question text, qvec vector,"
                " answer text, citations jsonb, hits int NOT NULL DEFAULT 0,"
                " created_at timestamptz NOT NULL DEFAULT now(), used_at timestamptz NOT NULL DEFAULT now(),"
                " UNIQUE (document_id, mode, qnorm))")
            await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS text_md5 text")
            # gunluk kullanim sayaci (kota gostergesi)
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS ai_usage (day date NOT NULL, model text NOT NULL, kind text NOT NULL,"
                " requests int NOT NULL DEFAULT 0, tokens bigint NOT NULL DEFAULT 0,"
                " PRIMARY KEY (day, model, kind))")
            from app.ai import usage as _usage
            _usage.load_rows(await conn.fetch(
                "SELECT day::text AS day, model, kind, requests, tokens FROM ai_usage WHERE day >= current_date - 1"))
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS ai_user_usage (day date NOT NULL, user_id uuid NOT NULL,"
                " requests int NOT NULL DEFAULT 0, PRIMARY KEY (day, user_id))")
            _usage.load_user_rows(await conn.fetch(
                "SELECT day::text AS day, user_id, requests FROM ai_user_usage WHERE day >= current_date - 1"))
    except Exception:  # noqa
        pass
    # Okuma konumu (cihazlar arasi) ve taslak surum gecmisi
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            await _migrate_reading_and_versions(conn)
    except Exception as e:  # noqa
        print("okuma/surum migrasyonu basarisiz:", repr(e))
    # Kaynak <-> defter coka-cok iliskisi (bir kaynak birden cok defterde olabilir)
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            await _migrate_document_collections(conn)
    except Exception as e:  # noqa
        print("document_collections migrasyonu basarisiz:", repr(e))
    # Cop kutusu (yumusak silme): deleted_at / trash_links sutunlari (Ajan P)
    try:
        from app.db.session import get_pool
        from app.api.documents import ensure_trash_schema
        pool = await get_pool()
        async with pool.acquire() as conn:
            await ensure_trash_schema(conn)
    except Exception as e:  # noqa
        print("cop kutusu migrasyonu basarisiz:", repr(e))
    # TY PDF 2.0: belge taslagi + Atolye (aralikli tekrar durumu, gunluk calisma kaydi)
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            await _migrate_v2(conn)
    except Exception as e:  # noqa
        print("v2 (belge taslagi / atolye) migrasyonu basarisiz:", repr(e))
    # Auth semasi (token_version, password_resets) trafik gelmeden hazir olsun
    try:
        from app.db.session import get_pool
        from app.db.auth_migrations import ensure_auth_schema
        pool = await get_pool()
        async with pool.acquire() as conn:
            await ensure_auth_schema(conn)
    except Exception as e:  # noqa - ilk auth isteginde yeniden denenir
        print("auth migrasyonu basarisiz:", repr(e))
    # Guvenlik (Supabase uyarisi rls_disabled_in_public): public semadaki tum tablolarda RLS acik olsun.
    # Uygulama veritabanina dogrudan, tablo sahibi olarak baglanir -> RLS onu etkilemez; yalniz Supabase'in
    # disariya acik REST/anon erisimi kapanir. Sonradan (ilk istekte) olusan tablolar icin bir kez daha calisir.
    import asyncio as _asyncio
    await _enable_rls()
    async def _rls_later():
        await _asyncio.sleep(120)
        await _enable_rls()
    _asyncio.create_task(_rls_later())
    # Model havuzu: bu anahtarda olmayan modelleri bastan ele (bos istek harcamasin)
    try:
        from app.ai.gemini_provider import refresh_pool
        await _asyncio.to_thread(refresh_pool)
    except Exception:  # noqa
        pass
    flusher = _asyncio.create_task(_flush_usage_loop())
    backuper = _asyncio.create_task(_backup_loop())
    trash_purger = _asyncio.create_task(_trash_purge_loop())   # 30 gunden eski cop ogeleri, gunde bir
    # Eski kaynaklarda file_hash bos: bir kez arka planda doldur (kopya yuklemeyi yakalamak icin)
    hasher = _asyncio.create_task(_backfill_hashes_once())
    # 2.0: mevcut vurgulari belge taslaklarina bir kez aktar (Atolye ilk gunden dolu)
    doc_draft_filler = _asyncio.create_task(_backfill_doc_drafts_once())
    # Ses onbellegi butcesi: gunde bir kez en eski kayitlari sil (S1/M6)
    tts_trimmer = _asyncio.create_task(_tts_trim_loop())
    # Yarim kalmis belgeleri kaldigi yerden isle (sunucu uyuyup uyandiginda sart)
    try:
        from app.workers.tasks import resume_unfinished
        await resume_unfinished()
    except Exception:  # noqa
        pass
    yield
    flusher.cancel()
    backuper.cancel()
    trash_purger.cancel()
    hasher.cancel()
    doc_draft_filler.cancel()
    tts_trimmer.cancel()
    try:
        await _flush_usage()
    except Exception:  # noqa
        pass
    await close_pool()


async def _enable_rls():
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            rows = await conn.fetch(
                "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity "
                "AND pg_get_userbyid(c.relowner) = current_user")
            for r in rows:
                name = r["relname"].replace('"', '""')
                try:
                    await conn.execute(f'ALTER TABLE public."{name}" ENABLE ROW LEVEL SECURITY')
                except Exception as e:  # noqa
                    print("RLS acilamadi:", name, repr(e)[:120])
            if rows:
                print("RLS acildi:", ", ".join(r["relname"] for r in rows))
    except Exception as e:  # noqa
        print("RLS kontrolu basarisiz:", repr(e)[:160])


async def _migrate_document_collections(conn):
    """Idempotent. document_collections tablosu + documents.file_hash; mevcut
    documents.collection_id degerleri TEK SEFER bag tablosuna kopyalanir (typdf_migrations isareti; genel adli schema_migrations baska araclarla cakisabilir).
    documents.collection_id silinmez; geriye uyum icin 'ilk bag' olarak guncel tutulur."""
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS file_hash text")
    await conn.execute(
        "CREATE INDEX IF NOT EXISTS documents_user_hash_idx ON documents (user_id, file_hash) WHERE file_hash IS NOT NULL")
    await conn.execute(
        "CREATE TABLE IF NOT EXISTS document_collections ("
        " document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,"
        " collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,"
        " added_at timestamptz NOT NULL DEFAULT now(),"
        " PRIMARY KEY (document_id, collection_id))")
    await conn.execute(
        "CREATE INDEX IF NOT EXISTS document_collections_col_idx ON document_collections (collection_id, document_id)")
    await conn.execute(
        "CREATE TABLE IF NOT EXISTS typdf_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
    async with conn.transaction():
        done = await conn.fetchval(
            "SELECT 1 FROM typdf_migrations WHERE name='document_collections_backfill' FOR UPDATE")
        if done:
            # Yakalama: deploy sirasinda ESKI surumun yalniz collection_id yazdigi (hic bagi olmayan)
            # kaynaklar. Bagi olan kaynaga dokunulmaz -> kullanicinin kaldirdigi baglar geri gelmez.
            await conn.execute(
                """INSERT INTO document_collections (document_id, collection_id, added_at)
                   SELECT d.id, d.collection_id, d.created_at
                   FROM documents d JOIN collections c ON c.id = d.collection_id AND c.user_id = d.user_id
                   WHERE d.collection_id IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM document_collections x WHERE x.document_id = d.id)
                   ON CONFLICT (document_id, collection_id) DO NOTHING""")
            return
        await conn.execute(
            """INSERT INTO document_collections (document_id, collection_id, added_at)
               SELECT d.id, d.collection_id, d.created_at
               FROM documents d JOIN collections c ON c.id = d.collection_id AND c.user_id = d.user_id
               WHERE d.collection_id IS NOT NULL
               ON CONFLICT (document_id, collection_id) DO NOTHING""")
        await conn.execute(
            "INSERT INTO typdf_migrations (name) VALUES ('document_collections_backfill') ON CONFLICT (name) DO NOTHING")


async def _migrate_v2(conn):
    """Idempotent. documents.draft/draft_rev/draft_at (belge taslagi); study_state + study_log (Atolye)."""
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS draft text")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS draft_rev int NOT NULL DEFAULT 0")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS draft_at timestamptz")
    await conn.execute(
        "CREATE TABLE IF NOT EXISTS study_state ("
        " user_id uuid NOT NULL, key text NOT NULL,"
        " box int NOT NULL DEFAULT 0, due timestamptz, seen int NOT NULL DEFAULT 0, last text,"
        " updated_at timestamptz NOT NULL DEFAULT now(),"
        " PRIMARY KEY (user_id, key))")
    # gunluk yeni kart siniri (15) icin: kartin ilk goruldugu an
    await conn.execute("ALTER TABLE study_state ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()")
    await conn.execute("CREATE INDEX IF NOT EXISTS study_state_due_idx ON study_state (user_id, due)")
    await conn.execute(
        "CREATE TABLE IF NOT EXISTS study_log ("
        " user_id uuid NOT NULL, day date NOT NULL,"
        " count int NOT NULL DEFAULT 0, known int NOT NULL DEFAULT 0,"
        " PRIMARY KEY (user_id, day))")


async def _migrate_reading_and_versions(conn):
    """Idempotent. documents: okuma konumu sutunlari (TO-1); draft_versions: taslak surum gecmisi (TO-3)."""
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS last_page int")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS num_pages int")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS progress_pct int")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS reading_at timestamptz")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS media_pos real")
    await conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS reading_device text")
    await conn.execute(
        "CREATE TABLE IF NOT EXISTS draft_versions ("
        " id bigserial PRIMARY KEY,"
        " collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,"
        " rev int NOT NULL,"
        " blocks jsonb NOT NULL,"
        " created_at timestamptz NOT NULL DEFAULT now(),"
        " UNIQUE (collection_id, rev))")
    await conn.execute(
        "CREATE INDEX IF NOT EXISTS draft_versions_col_idx ON draft_versions (collection_id, created_at DESC)")


async def _backfill_hashes_once():
    """Acilistan kisa sure sonra, file_hash bos kaynaklarin sha1'ini bir kez hesaplar (TK-6).
    typdf_migrations isareti ile yalniz bir kez calisir; hata olursa bir sonraki acilista yeniden dener."""
    import asyncio as _asyncio
    await _asyncio.sleep(90)
    try:
        from app.db.session import get_pool
        from app.api.documents import backfill_file_hashes
        pool = await get_pool()
        async with pool.acquire() as conn:
            done = await conn.fetchval("SELECT 1 FROM typdf_migrations WHERE name='file_hash_backfill'")
            if done:
                return
            res = await backfill_file_hashes(conn, user_id=None, limit=500)
            if not res.get("remaining"):
                await conn.execute(
                    "INSERT INTO typdf_migrations (name) VALUES ('file_hash_backfill') ON CONFLICT (name) DO NOTHING")
    except Exception as e:  # noqa
        print("file_hash doldurma basarisiz:", repr(e))


async def _backfill_doc_drafts_once():
    """2.0: mevcut vurgulari her belgenin (yeni, bos) taslagina bir kez aktarir -> Atolye ilk gunden dolu.
    Defter taslaklarina dokunmaz (orada "Mevcut vurgularini getir" dugmesi var). typdf_migrations isaretli."""
    import asyncio as _asyncio
    await _asyncio.sleep(45)
    try:
        from app.db.session import get_pool
        from app.services.accumulate import import_highlights
        pool = await get_pool()
        async with pool.acquire() as conn:
            if await conn.fetchval("SELECT 1 FROM typdf_migrations WHERE name='v2_doc_draft_backfill'"):
                return
            rows = await conn.fetch(
                """SELECT DISTINCT d.id, d.user_id FROM documents d JOIN notes n ON n.document_id = d.id
                   WHERE d.deleted_at IS NULL AND n.deleted_at IS NULL""")
            for r in rows:
                try:
                    await import_highlights(conn, r["user_id"], "documents", str(r["id"]), [str(r["id"])])
                except Exception as e:  # noqa
                    print("belge taslagi aktarimi basarisiz:", r["id"], repr(e))
            await conn.execute(
                "INSERT INTO typdf_migrations (name) VALUES ('v2_doc_draft_backfill') ON CONFLICT (name) DO NOTHING")
    except Exception as e:  # noqa
        print("belge taslagi aktarimi basarisiz:", repr(e))


async def _flush_usage():
    from app.ai import usage
    from app.db.session import get_pool
    rows = usage.pop_dirty()
    urows = usage.pop_user_dirty()
    if not rows and not urows:
        return
    pool = await get_pool()
    async with pool.acquire() as conn:
        for (day, uid), req in urows:
            await conn.execute(
                """INSERT INTO ai_user_usage (day, user_id, requests) VALUES ($1::text::date,$2::uuid,$3)
                   ON CONFLICT (day, user_id) DO UPDATE SET requests=GREATEST(ai_user_usage.requests, EXCLUDED.requests)""",
                day, uid, req)
        for (day, model, kind), (req, tok) in rows:
            await conn.execute(
                """INSERT INTO ai_usage (day, model, kind, requests, tokens) VALUES ($1::text::date,$2,$3,$4,$5)
                   ON CONFLICT (day, model, kind) DO UPDATE
                   SET requests=GREATEST(ai_usage.requests, EXCLUDED.requests),
                       tokens=GREATEST(ai_usage.tokens, EXCLUDED.tokens)""",
                day, model, kind, req, tok)


async def _backup_loop():
    """Haftalik otomatik yedek: 6 saatte bir kontrol eder, son yedek 7 gunden eskiyse alir."""
    import asyncio as _asyncio
    await _asyncio.sleep(180)                  # acilis yukunu bekle
    while True:
        try:
            from app.services.backup import backup_if_due
            from app.db.session import get_pool
            pool = await get_pool()
            async with pool.acquire() as conn:
                await backup_if_due(conn)
        except Exception:  # noqa
            pass
        await _asyncio.sleep(6 * 3600)


async def _trash_purge_loop():
    """Gunluk temizlik: cop kutusunda 30 gunu doldurmus kaynak/defter/not/sohbetleri kalici siler."""
    import asyncio as _asyncio
    await _asyncio.sleep(300)                  # acilis yukunu bekle
    while True:
        try:
            from app.api.documents import purge_expired
            from app.db.session import get_pool
            pool = await get_pool()
            async with pool.acquire() as conn:
                await purge_expired(conn)
        except Exception:  # noqa
            pass
        await _asyncio.sleep(24 * 3600)


async def _flush_usage_loop():
    import asyncio as _asyncio
    while True:
        await _asyncio.sleep(60)
        try:
            await _flush_usage()
        except Exception:  # noqa
            pass


async def _tts_trim_loop():
    """Gunluk ses onbellegi temizligi: toplam bayt butcesi asildiysa en eski kayitlar silinir (S1/M6)."""
    import asyncio as _asyncio
    await _asyncio.sleep(240)                  # acilis yukunu bekle
    while True:
        try:
            from app.api.study import trim_tts_cache
            await trim_tts_cache()
        except Exception:  # noqa
            pass
        await _asyncio.sleep(24 * 3600)


app = FastAPI(title="PDF Öğrenme Asistanı API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
    allow_credentials=False, allow_methods=["*"], allow_headers=["*"],
)


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError):
    return JSONResponse(status_code=exc.status,
                        content={"error": {"code": exc.code, "user_message": exc.user_message}})


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/keepalive")
async def keepalive():
    # Supabase'i uyanik tutmak icin hafif bir DB sorgusu calistirir.
    try:
        from app.db.session import get_pool
        pool = await get_pool()
        async with pool.acquire() as conn:
            await conn.execute("SELECT 1")
        return {"status": "ok", "db": True}
    except Exception:  # noqa
        return {"status": "ok", "db": False}


@app.get("/me/export")
async def export_me(user=Depends(current_user)):
    """Kullanicinin tum verisi (defterler, kaynak bilgileri, notlar, sohbetler, taslaklar) tek JSON dosyasi."""
    from fastapi.responses import Response
    from app.services.backup import export_user
    from app.db.session import get_pool
    from datetime import date
    pool = await get_pool()
    async with pool.acquire() as conn:
        data = await export_user(conn, str(user["id"]))
    return Response(data, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="typdf-yedek-{date.today()}.json"'})


@app.get("/me/backup-status")
async def backup_status(user=Depends(current_user)):
    import asyncio as _asyncio
    from app.services.backup import last_backup_time
    try:
        t = await _asyncio.to_thread(last_backup_time)
    except Exception:  # noqa
        t = None
    return {"last_backup": t.isoformat() if t else None}


_CLIENT_LOG: list = []


@app.post("/client-log")
async def client_log(body: dict, user=Depends(current_user)):
    """Istemci hata kaydi (ornegin iPad'de PDF acilamadi): son 50 kayit bellekte tutulur."""
    import time as _t
    _CLIENT_LOG.append({"at": _t.strftime("%Y-%m-%d %H:%M:%S"), "user": str(user.get("id")),
                        **{k: str(v)[:600] for k, v in (body or {}).items()}})
    del _CLIENT_LOG[:-50]
    return {"ok": True}


@app.get("/client-log")
async def client_log_list(user=Depends(current_user)):
    return _CLIENT_LOG if user.get("is_owner") else []


@app.get("/usage")
async def usage_status(user=Depends(current_user)):
    """Yapay zeka kullanim gostergesi. Herkes: kendi kullanimi (me) ve yenilenme saati.
    Model listeleri ve uygulama geneli sayaclar yalniz sahibe (owner) dolu gelir."""
    from app.ai import usage
    from app.ai.gemini_provider import pool_models
    from app.services.tts_service import _tts_models
    snap = usage.snapshot()
    owner = bool(user.get("is_owner"))
    me = {"used": usage.user_used(str(user["id"])), "limit": usage.user_limit(),
          "owner": owner, "reset_local": usage.reset_local()}
    # Servis (saglayici) ozeti: model adi vermeden aktif | yogun | doldu.
    # TK ajani usage.service_state() yaziyorsa (ek: kac dk sonra acilir) onu kullan; yoksa yerel hesap.
    service: object
    try:
        service = usage.service_state()  # type: ignore[attr-defined]
    except Exception:  # noqa - fonksiyon yoksa ya da hata verirse
        sts = [usage.status(m) for m in pool_models()]
        service = ("doldu" if all(s in ("gunluk_doldu", "yok") for s in sts)
                   else "yogun" if not any(s == "aktif" for s in sts) else "aktif")
    if not owner:
        return {
            "day": snap["day"],
            "reset_at": usage.next_reset().isoformat(),
            "kinds": {},
            "text_models": [],
            "tts_models": [],
            "embed": [],
            "service": service,
            "me": me,
        }
    def models(lst, kind):
        out = []
        for m in lst:
            st = usage.status(m)
            if st == "yok":
                continue
            req = sum(r["requests"] for r in snap["rows"] if r["model"] == m)
            out.append({"model": m, "status": st, "requests": req, "kind": kind})
        return out
    kinds = {}
    for r in snap["rows"]:
        k = kinds.setdefault(r["kind"], {"requests": 0, "tokens": 0})
        k["requests"] += r["requests"]; k["tokens"] += r["tokens"]
    return {
        "day": snap["day"],
        "reset_at": usage.next_reset().isoformat(),
        "kinds": kinds,
        "text_models": models(pool_models(), "metin"),
        "tts_models": models(_tts_models(), "ses"),
        "embed": {"model": settings.gemini_embed_model, "status": usage.status(settings.gemini_embed_model)},
        "service": service,
        "me": me,
    }


app.include_router(auth.router)
app.include_router(documents.router)
app.include_router(documents.trash_router)
app.include_router(chat.router)
app.include_router(notes.router)
app.include_router(study.router)
app.include_router(collections.router)
app.include_router(research.router)
app.include_router(drafts.router)
app.include_router(exports.router)
app.include_router(doc_drafts.router)      # TY PDF 2.0: belge taslagi
from app.api import lecture as _lecture; app.include_router(_lecture.router)  # noqa: E402,E702 - sesli ozet (S2)
from app.api import study_notes as _study_notes; app.include_router(_study_notes.router)  # noqa: E402,E702 - 3.0 Calisma notu (N)
from app.api import visuals as _visuals; app.include_router(_visuals.router)  # noqa: E402,E702 - gorsel anlatim (bolum semasi)
