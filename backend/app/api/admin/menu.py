"""Kya karta hai: Admin menu — categories CRUD aur menu items (options, combos) create/update.
Kya nahi karna: category ko dusre restaurant se link mat karo; item delete ke bajaye archive hi karo; option_groups/components PATCH me partial merge mat karo (poora set replace hota hai)."""
import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.deps import StaffContext, get_db, require_roles
from app.models.menu import MenuCategory, MenuItem, MenuItemComponent, MenuOption, MenuOptionGroup
from app.schemas.admin import (
    AdminItemOut,
    AdminMenuCategoryOut,
    AdminMenuOut,
    CategoryCreate,
    CategoryOut,
    CategoryUpdate,
    ComponentInput,
    MenuItemCreate,
    MenuItemUpdate,
    OptionGroupInput,
)
from app.services.audit import write_audit

router = APIRouter()

MENU_ROLES = ("owner", "manager")


def _get_category(db: Session, restaurant_id: uuid.UUID, category_id: uuid.UUID, *, for_create: bool = False) -> MenuCategory:
    category = db.execute(
        select(MenuCategory).where(
            MenuCategory.id == category_id, MenuCategory.restaurant_id == restaurant_id
        )
    ).scalar_one_or_none()
    if category is None:
        if for_create:
            raise HTTPException(status_code=400, detail="Invalid category")
        raise HTTPException(status_code=404, detail="Category not found")
    return category


def _add_groups(db: Session, item_id: uuid.UUID, groups: list[OptionGroupInput]) -> None:
    for gi, g in enumerate(groups):
        group = MenuOptionGroup(
            item_id=item_id,
            name=g.name,
            required=g.required,
            min_select=g.min_select,
            max_select=g.max_select,
            sort_order=gi,
        )
        db.add(group)
        db.flush()
        for oi, o in enumerate(g.options):
            db.add(
                MenuOption(
                    group_id=group.id,
                    name=o.name,
                    price_delta_paise=o.price_delta_paise,
                    is_available=o.is_available,
                    sort_order=oi,
                )
            )
    db.flush()


def _add_components(db: Session, item_id: uuid.UUID, components: list[ComponentInput]) -> None:
    for ci, c in enumerate(components):
        db.add(
            MenuItemComponent(
                item_id=item_id, name=c.name, quantity=c.quantity, sort_order=ci
            )
        )
    db.flush()


def _admin_items_payload(
    db: Session,
    items: list[MenuItem],
    category_names: dict[uuid.UUID, str],
    default_tax_rate_bp: int,
) -> list[dict]:
    """Items ke option groups/options/components bulk me load karke AdminItem dicts banata hai."""
    item_ids = [i.id for i in items]
    if not item_ids:
        return []
    groups = list(
        db.execute(
            select(MenuOptionGroup)
            .where(MenuOptionGroup.item_id.in_(item_ids))
            .order_by(MenuOptionGroup.sort_order, MenuOptionGroup.id)
        ).scalars()
    )
    group_ids = [g.id for g in groups]
    options = (
        list(
            db.execute(
                select(MenuOption)
                .where(MenuOption.group_id.in_(group_ids))
                .order_by(MenuOption.sort_order, MenuOption.id)
            ).scalars()
        )
        if group_ids
        else []
    )
    components = list(
        db.execute(
            select(MenuItemComponent)
            .where(MenuItemComponent.item_id.in_(item_ids))
            .order_by(MenuItemComponent.sort_order, MenuItemComponent.id)
        ).scalars()
    )

    options_by_group: dict[uuid.UUID, list[MenuOption]] = defaultdict(list)
    for option in options:
        options_by_group[option.group_id].append(option)
    groups_by_item: dict[uuid.UUID, list[MenuOptionGroup]] = defaultdict(list)
    for group in groups:
        groups_by_item[group.item_id].append(group)
    comps_by_item: dict[uuid.UUID, list[MenuItemComponent]] = defaultdict(list)
    for comp in components:
        comps_by_item[comp.item_id].append(comp)

    result = []
    for item in items:
        effective_rate = int(item.tax_rate_bp) if item.tax_rate_bp is not None else int(default_tax_rate_bp)
        result.append(
            {
                "id": item.id,
                "category_id": item.category_id,
                "category_name": category_names.get(item.category_id, ""),
                "name": item.name,
                "description": item.description or "",
                "price_paise": int(item.price_paise),
                "tax_rate_bp": item.tax_rate_bp,
                "effective_tax_rate_bp": effective_rate,
                "is_veg": bool(item.is_veg),
                "is_combo": bool(item.is_combo),
                "is_available": bool(item.is_available),
                "is_archived": bool(item.is_archived),
                "image_url": item.image_url,
                "sort_order": int(item.sort_order),
                "option_groups": [
                    {
                        "id": g.id,
                        "name": g.name,
                        "required": bool(g.required),
                        "min_select": int(g.min_select),
                        "max_select": int(g.max_select),
                        "options": [
                            {
                                "id": o.id,
                                "name": o.name,
                                "price_delta_paise": int(o.price_delta_paise),
                                "is_available": bool(o.is_available),
                            }
                            for o in options_by_group.get(g.id, [])
                        ],
                    }
                    for g in groups_by_item.get(item.id, [])
                ],
                "components": [
                    {"id": c.id, "name": c.name, "quantity": int(c.quantity)}
                    for c in comps_by_item.get(item.id, [])
                ],
            }
        )
    return result


def _load_admin_item(db: Session, restaurant, item: MenuItem) -> dict:
    category = db.get(MenuCategory, item.category_id)
    names = {item.category_id: category.name} if category is not None else {}
    return _admin_items_payload(db, [item], names, restaurant.default_tax_rate_bp)[0]


# ---------- categories ----------

@router.get("/menu", response_model=AdminMenuOut)
def get_menu(
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    categories = list(
        db.execute(
            select(MenuCategory)
            .where(MenuCategory.restaurant_id == ctx.restaurant.id)
            .order_by(MenuCategory.sort_order, MenuCategory.name)
        ).scalars()
    )
    items = list(
        db.execute(
            select(MenuItem)
            .where(MenuItem.restaurant_id == ctx.restaurant.id)
            .order_by(MenuItem.sort_order, MenuItem.name)
        ).scalars()
    )
    category_names = {c.id: c.name for c in categories}
    payloads = _admin_items_payload(db, items, category_names, ctx.restaurant.default_tax_rate_bp)
    by_category: dict[uuid.UUID, list[dict]] = defaultdict(list)
    for p in payloads:
        by_category[p["category_id"]].append(p)
    return {
        "categories": [
            {
                "id": c.id,
                "name": c.name,
                "sort_order": int(c.sort_order),
                "items": by_category.get(c.id, []),
            }
            for c in categories
        ]
    }


@router.post("/categories", response_model=CategoryOut, status_code=201)
def create_category(
    payload: CategoryCreate,
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    category = MenuCategory(
        restaurant_id=ctx.restaurant.id, name=payload.name, sort_order=payload.sort_order
    )
    db.add(category)
    db.commit()
    db.refresh(category)
    return category


@router.patch("/categories/{category_id}", response_model=CategoryOut)
def update_category(
    category_id: uuid.UUID,
    payload: CategoryUpdate,
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    category = _get_category(db, ctx.restaurant.id, category_id)
    if "name" in payload.model_fields_set and payload.name is not None:
        category.name = payload.name
    if "sort_order" in payload.model_fields_set and payload.sort_order is not None:
        category.sort_order = payload.sort_order
    db.commit()
    db.refresh(category)
    return category


@router.delete("/categories/{category_id}", status_code=204)
def delete_category(
    category_id: uuid.UUID,
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    category = _get_category(db, ctx.restaurant.id, category_id)
    item_count = db.execute(
        select(func.count()).select_from(MenuItem).where(MenuItem.category_id == category.id)
    ).scalar_one()
    if item_count > 0:
        raise HTTPException(status_code=409, detail="Category has items. Move or delete them first.")
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="category.delete",
        entity_type="category",
        entity_id=category.id,
        details={"name": category.name},
    )
    db.delete(category)
    db.commit()
    return Response(status_code=204)


# ---------- items ----------

@router.post("/menu/items", response_model=AdminItemOut, status_code=201)
def create_menu_item(
    payload: MenuItemCreate,
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    _get_category(db, ctx.restaurant.id, payload.category_id, for_create=True)
    item = MenuItem(
        restaurant_id=ctx.restaurant.id,
        category_id=payload.category_id,
        name=payload.name,
        description=payload.description,
        price_paise=payload.price_paise,
        tax_rate_bp=payload.tax_rate_bp,
        is_veg=payload.is_veg,
        is_combo=payload.is_combo,
        is_available=payload.is_available,
        is_archived=payload.is_archived,
        image_url=payload.image_url,
        sort_order=payload.sort_order,
    )
    db.add(item)
    db.flush()
    _add_groups(db, item.id, payload.option_groups)
    _add_components(db, item.id, payload.components)
    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="menu.item.create",
        entity_type="menu_item",
        entity_id=item.id,
        details={"name": item.name, "price_paise": int(item.price_paise)},
    )
    db.commit()
    db.refresh(item)
    return _load_admin_item(db, ctx.restaurant, item)


@router.patch("/menu/items/{item_id}", response_model=AdminItemOut)
def update_menu_item(
    item_id: uuid.UUID,
    payload: MenuItemUpdate,
    ctx: StaffContext = Depends(require_roles(*MENU_ROLES)),
    db: Session = Depends(get_db),
):
    item = db.execute(
        select(MenuItem).where(
            MenuItem.id == item_id, MenuItem.restaurant_id == ctx.restaurant.id
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")

    fields = payload.model_fields_set
    changed: list[str] = []
    if "category_id" in fields and payload.category_id is not None:
        _get_category(db, ctx.restaurant.id, payload.category_id, for_create=True)
        item.category_id = payload.category_id
        changed.append("category_id")

    for field in (
        "name",
        "description",
        "price_paise",
        "is_veg",
        "is_combo",
        "is_available",
        "is_archived",
        "sort_order",
    ):
        if field in fields and getattr(payload, field) is not None:
            setattr(item, field, getattr(payload, field))
            changed.append(field)

    # tax_rate_bp aur image_url nullable hain: explicit null = default/null par reset.
    if "tax_rate_bp" in fields:
        item.tax_rate_bp = payload.tax_rate_bp
        changed.append("tax_rate_bp")
    if "image_url" in fields:
        item.image_url = payload.image_url
        changed.append("image_url")

    # option_groups/components present ho to poora set replace hota hai (partial merge nahi).
    if "option_groups" in fields and payload.option_groups is not None:
        db.execute(delete(MenuOptionGroup).where(MenuOptionGroup.item_id == item.id))
        db.flush()
        _add_groups(db, item.id, payload.option_groups)
        changed.append("option_groups")
    if "components" in fields and payload.components is not None:
        db.execute(delete(MenuItemComponent).where(MenuItemComponent.item_id == item.id))
        db.flush()
        _add_components(db, item.id, payload.components)
        changed.append("components")

    write_audit(
        db,
        restaurant_id=ctx.restaurant.id,
        actor_type="staff",
        actor_id=ctx.user.id,
        action="menu.item.update",
        entity_type="menu_item",
        entity_id=item.id,
        details={"fields": changed},
    )
    db.commit()
    db.refresh(item)
    return _load_admin_item(db, ctx.restaurant, item)
