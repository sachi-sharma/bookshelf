import pytest

from app.services.book_matching import same_title
from app.services.shelf_service import parse_book_line

API = "/api/v1"


@pytest.mark.parametrize("line, expected", [
    ("9. The Psychology of Money, Morgan Housel ★5", ("The Psychology of Money", "Morgan Housel", 5, False)),
    ("1. The Things They Carried, Tim O'Brien", ("The Things They Carried", "Tim O'Brien", None, False)),
    ("6. The Gate of the Feral Gods (DCC #4), Matt Dinniman", ("The Gate of the Feral Gods (DCC #4)", "Matt Dinniman", None, False)),
    ("1. The Subtle Art of Not Giving a F*ck, Mark Manson", ("The Subtle Art of Not Giving a F*ck", "Mark Manson", None, False)),
    ("Eat, Pray, Love, Elizabeth Gilbert", ("Eat, Pray, Love", "Elizabeth Gilbert", None, False)),
    ("- Dune by Frank Herbert ★★★★", ("Dune", "Frank Herbert", 4, False)),
    ("3. 1984, George Orwell", ("1984", "George Orwell", None, False)),
    ("Middlemarch, George Eliot (unread)", ("Middlemarch", "George Eliot", None, True)),
    ("Quit, Annie Duke - to read", ("Quit", "Annie Duke", None, True)),
    ("Piranesi", ("Piranesi", None, None, False)),
])
def test_parse_book_line(line, expected):
    assert tuple(parse_book_line(line)) == expected


@pytest.mark.parametrize("line", ["", "2026", "No date"])
def test_headings_are_not_books(line):
    assert parse_book_line(line) is None


def test_same_title():
    assert same_title("Thinking in Systems", "Thinking in Systems: A Primer")
    assert same_title("Carl's Doomsday Scenario (DCC #2)", "Carl’s Doomsday Scenario (Dungeon Crawler Carl, #2)")
    assert not same_title("Star Wars: Bloodline", "Star Wars: Thrawn")


def test_import_text_is_repeatable(client):
    text = "2026\n\n1. Circe, Madeline Miller ★5\n2. Quit, Annie Duke unread\n\nNo date\n\n1. Never Split the Difference, Chris Voss ★4"
    assert client.post(f"{API}/shelf/import-text", json={"text": text}).json() == {"added": 3, "updated": 0, "skipped": 0}
    assert client.post(f"{API}/shelf/import-text", json={"text": text}).json() == {"added": 0, "updated": 3, "skipped": 0}
    shelf = {b["title"]: b for b in client.get(f"{API}/shelf").json()}
    assert shelf["Circe"]["rating"] == 5 and shelf["Circe"]["status"] == "read"
    assert shelf["Quit"]["status"] == "want_to_read"
    assert "Don't Feel Their Pain, Label It" in [c["title"] for c in shelf["Never Split the Difference"]["chapters"]]


def test_goodreads_import_merges_with_pasted_books(client):
    client.post(f"{API}/shelf/import-text", json={"text": "Thinking in Systems, Donella Meadows ★3"})
    csv = (
        "Title,Author,ISBN,ISBN13,My Rating,Number of Pages,Date Read,Bookshelves,Exclusive Shelf,My Review\n"
        'Thinking in Systems: A Primer,Donella H. Meadows,"=""""","=""""",4,240,2024/01/02,,read,\n'
        'Middlemarch,George Eliot,"=""""","=""""",0,880,,to-read,to-read,\n'
    )
    response = client.post(f"{API}/shelf/import-goodreads", files={"file": ("g.csv", csv.encode("utf-8-sig"))})
    assert response.json() == {"added": 1, "updated": 1, "skipped": 0}
    shelf = client.get(f"{API}/shelf").json()
    assert [(b["title"], b["rating"], b["status"]) for b in shelf] == [
        ("Thinking in Systems", 4, "read"), ("Middlemarch", None, "want_to_read"),
    ]


def test_wrong_file_is_refused(client):
    response = client.post(f"{API}/shelf/import-goodreads", files={"file": ("x.csv", b"a,b\n1,2")})
    assert response.status_code == 400


def test_paste_contents_change_status_and_remove(client):
    client.post(f"{API}/shelf/import-text", json={"text": "Quit, Annie Duke"})
    book_id = client.get(f"{API}/shelf").json()[0]["id"]
    contents = "Prologue\nChapter 1: First One ..... 12\n2. Second One\n10 Things to Know"
    assert client.patch(f"{API}/shelf/{book_id}", json={"contents": contents, "status": "want_to_read"}).status_code == 204
    book = client.get(f"{API}/shelf").json()[0]
    assert [(c["number"], c["title"]) for c in book["chapters"]] == [
        (None, "Prologue"), ("1", "First One"), ("2", "Second One"), ("10", "Things to Know"),
    ]
    assert book["status"] == "want_to_read"
    assert client.delete(f"{API}/shelf/{book_id}").status_code == 204
    assert client.get(f"{API}/shelf").json() == []
    assert client.patch(f"{API}/shelf/{book_id}", json={}).status_code == 404


def test_health(client):
    assert client.get("/health").json()["status"] == "healthy"
