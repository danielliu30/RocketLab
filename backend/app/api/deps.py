"""Dependency providers: pull the wired collaborators off app.state."""

from fastapi import Request


def get_service(request: Request):
    return request.app.state.service


def get_repo(request: Request):
    return request.app.state.repo


def get_settings(request: Request):
    return request.app.state.settings
