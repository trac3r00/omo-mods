"""Finite opt-in model: advance saturates at two."""

count = 0


def advance() -> None:
    global count
    if count < 2:
        count += 1


def within_limit() -> bool:
    return 0 <= count <= 2
