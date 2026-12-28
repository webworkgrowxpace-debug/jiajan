import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { PRODUCTS as STATIC_PRODUCTS } from '../data/catalog'
import { api } from './api'

const CatalogContext = createContext(null)

const DEFAULT_SETTINGS = {
  pickupPincode: '683550',
  packagingTareGrams: 60,
  freeShippingThreshold: 0,
  codEnabled: true,
}

export function CatalogProvider({ children }) {
  const [products, setProducts] = useState(STATIC_PRODUCTS)
  const [shippingSettings, setShippingSettings] = useState(DEFAULT_SETTINGS)

  const refreshCatalog = useCallback(async () => {
    try {
      const data = await api('/api/products.php')
      if (Array.isArray(data.products) && data.products.length > 0) {
        setProducts(data.products)
      }
      if (data.shippingSettings) {
        setShippingSettings((prev) => ({ ...prev, ...data.shippingSettings }))
      }
    } catch {
      // Static catalog fallback already loaded.
    }
  }, [])

  useEffect(() => {
    refreshCatalog()
  }, [refreshCatalog])

  const value = useMemo(() => {
    const bySlug = (slug) => products.find((p) => p.slug === slug)
    const inRange = (range) => products.filter((p) => p.range === range)
    const skus = Object.fromEntries(
      products.flatMap((item) => item.variants.map((variant) => [variant.sku, { product: item, variant }])),
    )
    return {
      products,
      shades: inRange('lips'),
      bySlug,
      inRange,
      skus,
      shippingSettings,
      refreshCatalog,
    }
  }, [products, shippingSettings, refreshCatalog])

  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
}

export const useCatalog = () => useContext(CatalogContext)
